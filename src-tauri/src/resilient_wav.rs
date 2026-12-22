//! 書き込みの失敗に耐える WAV（16 bit）の書き手。
//!
//! 録音はやり直せないので、ディスクの空き不足などで書けなくなっても録音を終わらせない。
//! - 書けない間の音はメモリに溜め、書けるようになったら続きから書く（pump を呼ぶたびに試す）
//! - 溜められる量を超えた分は、同じ長さの無音に置き換える（時刻がずれると、文字起こしの時刻から再生できない）
//! - 毎回、書いた位置を指定してから書く。途中で失敗しても、次の書き込みの位置がずれない

#![cfg_attr(not(any(target_os = "macos", target_os = "windows", target_os = "ios")), allow(dead_code))]

use std::collections::VecDeque;
use std::io::{self, Seek, SeekFrom, Write};
use std::time::{Duration, Instant};

const HEADER_LEN: u64 = 44;
/// 1 回の write で渡す大きさ
const IO_CHUNK: usize = 64 * 1024;
/// 失敗のあと、次に試すまでの間
const RETRY_AFTER: Duration = Duration::from_secs(1);

enum Part {
    Audio(Vec<u8>),
    /// 溜めきれなかった分（バイト数）。無音として書く
    Silence(u64),
}

pub struct ResilientWav<S: Write + Seek> {
    sink: S,
    channels: u16,
    rate: u32,
    /// ファイルに書けた音のバイト数
    written: u64,
    queue: VecDeque<Part>,
    /// 先頭の Audio のうち、書き終えたバイト数
    head_off: usize,
    /// queue の Audio の残り（バイト）
    queued_audio: usize,
    /// queue の残り（無音を含むバイト数）
    queued_total: u64,
    max_queued: usize,
    lost: u64,
    /// 無音に置き換えた範囲（音の先頭からのバイト位置）
    silent: Vec<(u64, u64)>,
    failing: bool,
    retry_at: Option<Instant>,
    /// 最後にヘッダへ書いた長さ
    header_len: Option<u64>,
}

impl<S: Write + Seek> ResilientWav<S> {
    /// ヘッダを書いて始める。ここで書けないなら録音を始めない
    pub fn create(sink: S, channels: u16, rate: u32, max_queued: usize) -> io::Result<Self> {
        let mut w = Self {
            sink,
            channels,
            rate,
            written: 0,
            queue: VecDeque::new(),
            head_off: 0,
            queued_audio: 0,
            queued_total: 0,
            max_queued,
            lost: 0,
            silent: Vec::new(),
            failing: false,
            retry_at: None,
            header_len: None,
        };
        w.write_header()?;
        Ok(w)
    }

    fn block_align(&self) -> u64 {
        u64::from(self.channels) * 2
    }

    fn to_ms(&self, bytes: u64) -> u64 {
        bytes * 1000 / (u64::from(self.rate) * self.block_align())
    }

    /// まだ書けていない長さ（ミリ秒）
    pub fn pending_ms(&self) -> u64 {
        self.to_ms(self.queued_total)
    }

    /// 溜めきれず無音に置き換えた長さ（ミリ秒）
    pub fn lost_ms(&self) -> u64 {
        self.to_ms(self.lost)
    }

    /// 無音に置き換えた範囲（開始, 終わり。ミリ秒）
    pub fn silent_ranges_ms(&self) -> Vec<(u64, u64)> {
        self.silent.iter().map(|&(s, e)| (self.to_ms(s), self.to_ms(e))).collect()
    }

    /// 直近の書き込みに失敗していて、まだ書けていない
    pub fn failing(&self) -> bool {
        self.failing
    }

    pub fn push(&mut self, samples: &[i16]) {
        if samples.is_empty() {
            return;
        }
        let n = samples.len() * 2;
        let start = self.written + self.queued_total;
        self.queued_total += n as u64;
        if self.queued_audio + n > self.max_queued {
            self.lost += n as u64;
            match self.silent.last_mut() {
                Some(r) if r.1 == start => r.1 += n as u64,
                _ => self.silent.push((start, start + n as u64)),
            }
            if let Some(Part::Silence(s)) = self.queue.back_mut() {
                *s += n as u64;
            } else {
                self.queue.push_back(Part::Silence(n as u64));
            }
            return;
        }
        self.queued_audio += n;
        let bytes = samples.iter().flat_map(|s| s.to_le_bytes());
        match self.queue.back_mut() {
            Some(Part::Audio(b)) if b.len() < IO_CHUNK => b.extend(bytes),
            _ => self.queue.push_back(Part::Audio(bytes.collect())),
        }
    }

    /// 溜まっている分を書く。失敗したら溜めたまま戻り、しばらくは試さない
    pub fn pump(&mut self, now: Instant) {
        if self.retry_at.is_some_and(|t| now < t) {
            return;
        }
        match self.drain() {
            Ok(()) => {
                self.failing = false;
                self.retry_at = None;
            }
            Err(e) => self.note_failure(now, &e),
        }
    }

    fn note_failure(&mut self, now: Instant, e: &io::Error) {
        if !self.failing {
            eprintln!("[resilient_wav] 書き込めないので溜めて試し直します: {e}");
        }
        self.failing = true;
        self.retry_at = Some(now + RETRY_AFTER);
    }

    fn drain(&mut self) -> io::Result<()> {
        static ZEROS: [u8; IO_CHUNK] = [0; IO_CHUNK];
        if self.queue.is_empty() {
            return Ok(());
        }
        // 直前の失敗やヘッダの更新で位置が動いていても、続きから書く
        self.sink.seek(SeekFrom::Start(HEADER_LEN + self.written))?;
        while let Some(part) = self.queue.front_mut() {
            let (n, done) = match part {
                Part::Audio(b) => {
                    let end = b.len().min(self.head_off + IO_CHUNK);
                    let n = write_some(&mut self.sink, &b[self.head_off..end])?;
                    self.head_off += n;
                    self.queued_audio -= n;
                    (n, self.head_off == b.len())
                }
                Part::Silence(left) => {
                    let want = (*left).min(IO_CHUNK as u64) as usize;
                    let n = write_some(&mut self.sink, &ZEROS[..want])?;
                    *left -= n as u64;
                    (n, *left == 0)
                }
            };
            self.written += n as u64;
            self.queued_total -= n as u64;
            if done {
                self.queue.pop_front();
                self.head_off = 0;
            }
        }
        Ok(())
    }

    /// ここまでに書けた長さをヘッダへ反映する（途中で落ちても、そこまで読める）
    pub fn sync_header(&mut self, now: Instant) {
        if self.retry_at.is_some_and(|t| now < t) {
            return;
        }
        if let Err(e) = self.write_header() {
            self.note_failure(now, &e);
        }
    }

    fn write_header(&mut self) -> io::Result<()> {
        // 途中で切れた書き込みの端数は、長さに入れない
        let data = self.written - self.written % self.block_align();
        if self.header_len == Some(data) {
            return Ok(());
        }
        let data32 = u32::try_from(data).unwrap_or(u32::MAX - 36);
        let byte_rate = self.rate * self.block_align() as u32;
        let mut h = Vec::with_capacity(HEADER_LEN as usize);
        h.extend_from_slice(b"RIFF");
        h.extend_from_slice(&(data32 + 36).to_le_bytes());
        h.extend_from_slice(b"WAVEfmt ");
        h.extend_from_slice(&16u32.to_le_bytes());
        h.extend_from_slice(&1u16.to_le_bytes());
        h.extend_from_slice(&self.channels.to_le_bytes());
        h.extend_from_slice(&self.rate.to_le_bytes());
        h.extend_from_slice(&byte_rate.to_le_bytes());
        h.extend_from_slice(&(self.block_align() as u16).to_le_bytes());
        h.extend_from_slice(&16u16.to_le_bytes());
        h.extend_from_slice(b"data");
        h.extend_from_slice(&data32.to_le_bytes());
        self.sink.seek(SeekFrom::Start(0))?;
        self.sink.write_all(&h)?;
        self.sink.flush()?;
        self.header_len = Some(data);
        Ok(())
    }

    /// 残りとヘッダを書ききる。失敗しても何も捨てないので、呼び直せる
    pub fn try_finish(&mut self) -> io::Result<()> {
        let r = self.drain().and_then(|()| self.write_header());
        match &r {
            Ok(()) => {
                self.failing = false;
                self.retry_at = None;
            }
            // 書けた所まではヘッダに残す
            Err(_) => {
                self.failing = true;
                let _ = self.write_header();
            }
        }
        r
    }
}

fn write_some<S: Write>(sink: &mut S, buf: &[u8]) -> io::Result<usize> {
    loop {
        match sink.write(buf) {
            Ok(0) => return Err(io::ErrorKind::WriteZero.into()),
            Ok(n) => return Ok(n),
            Err(e) if e.kind() == io::ErrorKind::Interrupted => {}
            Err(e) => return Err(e),
        }
    }
}

/// そのフォルダのあるディスクの空き（バイト）。分からなければ None
#[cfg(unix)]
pub fn free_bytes(dir: &std::path::Path) -> Option<u64> {
    use std::os::unix::ffi::OsStrExt;
    let c = std::ffi::CString::new(dir.as_os_str().as_bytes()).ok()?;
    // SAFETY: c は NUL 終端、st は statvfs が埋める
    let mut st: libc::statvfs = unsafe { std::mem::zeroed() };
    if unsafe { libc::statvfs(c.as_ptr(), &mut st) } != 0 {
        return None;
    }
    #[allow(clippy::unnecessary_cast)] // 型の幅が OS で違う
    Some(st.f_bavail as u64 * st.f_frsize as u64)
}

#[cfg(windows)]
pub fn free_bytes(dir: &std::path::Path) -> Option<u64> {
    use std::os::windows::ffi::OsStrExt;
    let wide: Vec<u16> = dir.as_os_str().encode_wide().chain(Some(0)).collect();
    let mut free = 0u64;
    // SAFETY: wide は NUL 終端、free は有効なポインタ
    let ok = unsafe {
        windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW(
            wide.as_ptr(),
            &mut free,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
        )
    };
    (ok != 0).then_some(free)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    /// 容量に上限のある入れ物。上限に達すると、入るだけ書いたあと失敗する
    struct Limited {
        inner: Cursor<Vec<u8>>,
        cap: usize,
    }
    impl Limited {
        fn new(cap: usize) -> Self {
            Self { inner: Cursor::new(Vec::new()), cap }
        }
    }
    impl Write for Limited {
        fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
            let room = self.cap.saturating_sub(self.inner.position() as usize);
            if room == 0 {
                return Err(io::Error::other("No space left on device"));
            }
            self.inner.write(&buf[..buf.len().min(room)])
        }
        fn flush(&mut self) -> io::Result<()> {
            Ok(())
        }
    }
    impl Seek for Limited {
        fn seek(&mut self, pos: SeekFrom) -> io::Result<u64> {
            self.inner.seek(pos)
        }
    }

    fn ramp(from: i16, n: i16) -> Vec<i16> {
        (from..from + n).collect()
    }

    fn read_back(w: &ResilientWav<Limited>) -> Vec<i16> {
        let bytes = w.sink.inner.get_ref().clone();
        let mut r = hound::WavReader::new(Cursor::new(bytes)).expect("読める WAV");
        r.samples::<i16>().map(|s| s.unwrap()).collect()
    }

    #[test]
    fn writes_plain_wav() {
        let mut w = ResilientWav::create(Limited::new(1 << 20), 2, 16_000, 1 << 20).unwrap();
        w.push(&ramp(0, 100));
        w.pump(Instant::now());
        w.push(&ramp(100, 100));
        w.try_finish().unwrap();
        assert_eq!(read_back(&w), ramp(0, 200));
        assert_eq!(w.pending_ms(), 0);
    }

    #[test]
    fn resumes_without_loss_after_disk_full() {
        // 44 + 101 バイトで満杯（フレームの途中・サンプルの途中で切れる）
        let mut w = ResilientWav::create(Limited::new(145), 2, 16_000, 1 << 20).unwrap();
        let t0 = Instant::now();
        w.push(&ramp(0, 100));
        w.pump(t0);
        assert!(w.failing());
        // ヘッダは端数を除いた長さ。途中でも読める
        w.sync_header(t0 + Duration::from_secs(2));
        assert_eq!(read_back(&w), ramp(0, 50));
        // すぐには試し直さない
        w.sink.cap = 1 << 20;
        w.push(&ramp(100, 100));
        w.pump(t0 + Duration::from_millis(10));
        assert!(w.failing());
        // 空いたら、ヘッダの書き込みで位置が動いていても続きから書く
        w.pump(t0 + Duration::from_secs(10));
        assert!(!w.failing());
        w.try_finish().unwrap();
        assert_eq!(read_back(&w), ramp(0, 200));
        assert_eq!(w.lost_ms(), 0);
    }

    #[test]
    fn overflow_becomes_silence_and_keeps_time() {
        // 1 バイトも書けず、40 サンプルぶんまでしか溜められない
        let mut w = ResilientWav::create(Limited::new(44), 2, 1000, 80).unwrap();
        let t0 = Instant::now();
        w.push(&ramp(1, 40));
        w.pump(t0);
        w.push(&ramp(41, 20));
        w.push(&ramp(61, 20));
        assert_eq!(w.lost_ms(), 20);
        assert_eq!(w.silent_ranges_ms(), vec![(20, 40)]);
        assert_eq!(w.pending_ms(), 40);
        w.sink.cap = 1 << 20;
        w.pump(t0 + Duration::from_secs(2));
        w.push(&ramp(81, 20));
        w.try_finish().unwrap();
        let mut expected = ramp(1, 40);
        expected.extend(std::iter::repeat_n(0, 40));
        expected.extend(ramp(81, 20));
        assert_eq!(read_back(&w), expected);
    }

    #[test]
    fn try_finish_can_be_called_again() {
        let mut w = ResilientWav::create(Limited::new(44 + 40), 2, 16_000, 1 << 20).unwrap();
        w.push(&ramp(0, 100));
        assert!(w.try_finish().is_err());
        assert_eq!(read_back(&w), ramp(0, 20));
        w.sink.cap = 1 << 20;
        w.try_finish().unwrap();
        assert_eq!(read_back(&w), ramp(0, 100));
    }

    #[test]
    fn create_fails_when_header_cannot_be_written() {
        assert!(ResilientWav::create(Limited::new(10), 2, 16_000, 1024).is_err());
    }

    /// 本物の満杯のディスクで確かめる。SMALL_DISK に小さなディスクイメージのマウント先を渡す
    #[test]
    #[ignore]
    fn survives_real_full_disk() {
        let dir = std::path::PathBuf::from(std::env::var("SMALL_DISK").expect("SMALL_DISK"));
        let (wav, filler) = (dir.join("rec.wav"), dir.join("filler"));
        let mut w = ResilientWav::create(std::fs::File::create(&wav).unwrap(), 2, 16_000, 1 << 24).unwrap();
        let mut f = std::fs::File::create(&filler).unwrap();
        let mut written = 0usize;
        while let Ok(n) = f.write(&[7u8; 4096]) {
            written += n;
        }
        println!("埋めた量 {written}, 空き {:?}", free_bytes(&dir));
        let samples: Vec<i16> = (0..400_000).map(|i| (i % 30_000) as i16).collect();
        let mut now = Instant::now();
        let mut failed = false;
        for (i, c) in samples.chunks(3200).enumerate() {
            w.push(c);
            w.pump(now);
            w.sync_header(now);
            failed |= w.failing();
            now += Duration::from_millis(100);
            if i == 80 {
                assert!(failed, "満杯になっていない");
                drop(std::fs::remove_file(&filler));
                f = std::fs::File::open(&wav).unwrap(); // 消したファイルの場所を手放す
            }
        }
        drop(f);
        w.try_finish().unwrap();
        let mut r = hound::WavReader::open(&wav).unwrap();
        let got: Vec<i16> = r.samples::<i16>().map(|s| s.unwrap()).collect();
        assert_eq!(got, samples);
        assert_eq!(w.lost_ms(), 0);
    }

    #[cfg(any(unix, windows))]
    #[test]
    fn free_bytes_reads_current_disk() {
        assert!(free_bytes(&std::env::temp_dir()).is_some());
        assert!(free_bytes(std::path::Path::new("/no/such/dir/graphium")).is_none());
    }
}
