// iPad 版だけの言い回し
//
// 文言はパソコンを前提に書いてあるので、iPad では「このパソコン」「クリック」などが合わない。
// 辞書を読み込むときに 1 度だけ、iPad 向けの辞書へ作り替える（パソコンと Web の文言は変えない）。
//   1. 決まった言い換え（このパソコン → この iPad、クリック → タップ）は規則でまとめて直す
//   2. 規則で直せない文（iPad では事実が違うもの）は、下の表の文に差し替える
// 新しく足した文言にも 1 が効くので、足すときに iPad を気にしなくてよい。
// iPhone で動くときは、最後に「iPad」を「iPhone」へ読み替える（同じアプリ・同じ中身なので文は共通）。

import { ownSet } from "../lib/own-table";

export type IpadLocale = "en" | "ja" | "ko";

type Rule = readonly [RegExp, string];

const RULES: Record<IpadLocale, readonly Rule[]> = {
  ja: [
    // 英字と和文のあいだには空白を入れる（「この iPad で」）
    [/(?:このパソコン|この PC|この Mac)(?=[ぁ-んァ-ヶ一-龠])/g, "この iPad "],
    [/このパソコン|この PC|この Mac/g, "この iPad"],
    [/ダブルクリック/g, "ダブルタップ"],
    // 右クリックと Shift+クリックは、つないだマウスとキーボードの操作なのでそのまま
    [/(?<!右|\+)クリック/g, "タップ"],
  ],
  en: [
    [/\b([Tt])his (?:computer|PC|Mac)\b/g, "$1his iPad"],
    [/\bDouble-click/g, "Double-tap"],
    [/\bdouble-click/g, "double-tap"],
    // "It clicked for me"（納得した）は操作ではないので、clicked は直さない
    [/(?<!(?:right|shift)-|\+)\bClick\b/g, "Tap"],
    [/(?<!(?:right|shift)-|\+)\bclick\b/g, "tap"],
    [/\bclicking\b/g, "tapping"],
  ],
  ko: [
    [/이 (?:컴퓨터|PC)/g, "이 iPad"],
    [/더블 ?클릭/g, "두 번 탭"],
    [/(?<!오른쪽 |우|\+)클릭/g, "탭"],
  ],
};

/** 規則では直せない文。キーは 3 言語でそろえる（ipad.test.ts が確かめる） */
export const IPAD_OVERRIDES: Record<IpadLocale, Record<string, string>> = {
  ja: {
    // App Store は「試作」「ベータ」の表示を受け付けない（審査ガイドライン 2.2）。印そのものは ui/experimental-mark.tsx が出さない
    "settings.group.experimental.title": "追加の機能",
    // iPad では Google Drive などのフォルダを保存先に選べない
    "welcome.saveLocationHint": "保存先は設定からいつでも変更できます。iCloud Drive のフォルダを選ぶと、ほかの端末の Graphium と同じノートを開けます。",
    // 既定のフォルダは「ファイル」アプリと Mac の Finder に見える（Info.ios.plist の UIFileSharingEnabled）。Google Drive などは選べない
    "settings.saveDir.help": "ノート・メディア・ナレッジ・アプリデータを保存するフォルダです。既定のフォルダは「ファイル」アプリの「このiPad内」→「Graphium」の中の「Graphium」で、Mac の Finder からも見えます。フォルダごと Mac や外付けの装置へコピーすれば、ほかの端末へ移せます。iCloud Drive のフォルダを選ぶと、ほかの端末の Graphium と同じノートを開けます。",
    // iPad には OS のゴミ箱が無く、その場で消える（src-tauri/src/lib.rs の mobile 用の trash）
    "trash.permanentDeleteMessage": "すぐに削除され、元に戻せません。",
    // LM Studio などは iPad の中では動かない
    "aiError.localModelCapacity": "LM Studio などで動くモデルの、一度に扱える量が足りませんでした。「コンテキスト長」を上げ、同時に処理する数（Max Concurrent Predictions）を 1 にして、モデルを読み込み直してください。",
    "aiError.localModelUnavailable": "LM Studio などで動くモデルが応答しませんでした。モデルが読み込まれているか、ほかのアプリが別のモデルを読み込ませていないかを確かめて、もう一度試してください。",
    "aiError.outputTruncated": "モデルの出力が上限で途中で切れました。考える部分（推論）で枠を使い切った可能性があります。LM Studio などで動かしているモデルならコンテキスト長を上げるか考える部分をオフに、そうでなければ別のモデルを試してください。",
    // iPad の既定は小さいほうのモデル（features/embedding/engine.ts）
    "aiInfo.embeddingModelDownloading": "意味の近さで検索するためのモデル（multilingual-e5-small・136 MB）を、この iPad に 1 度だけ取得しています。終わるまではテキスト一致で探します。進み具合は設定 → AI → 埋め込みモデルで見られます。",
    "settings.embeddingModel.defaultLocal": "既定（この iPad で multilingual-e5-small）",
    "settings.embeddingModel.localBgeM3": "bge-m3（587 MB・メモリを多く使います）",
    "settings.embeddingModel.localE5Small": "multilingual-e5-small（おすすめ・136 MB）",
    "settings.embeddingModel.localHelp": "この iPad で動く埋め込みモデルです。文は iPad の外に出ません。AI の接続先が埋め込みに対応していなくても（Anthropic など）、意味の近さで検索できます。初回に 1 度だけモデルを取得します。",
    // Chrome の拡張機能からは iPad に送れない
    "settings.group.sendIn.title": "スマホから送る",
    "settings.group.sendIn.summary": "スマホで撮った写真や記録",
    "settings.mobilePush.summary": "スマホで撮った写真を、この iPad に送れるようにします。",
    "settings.mobilePush.help": "スマホで撮ったものを、クラウドストレージ経由でこの iPad に送ります。この iPad は同期フォルダから取り込む側です。",
    "settings.export.help": "全ノートを書き出す… は、ノートをほかの場所で読んだり、ほかの AI や道具に渡したりするための形です。Markdown・来歴データ（PROV-JSON-LD）・ナレッジのページ・素材のファイルを選べ、ノートどうしのつながり（index.jsonld）も入ります。バックアップは、Graphium が読み戻すための生データです。素材やメモ・会話も含めた全データをフォルダへ写し、そのフォルダを保存先に指定すれば開けます（AI モデルなど取り直せるものは除きます）。",
    "startup.initFailedPermission": "ノートフォルダを開けませんでした。iPadOS がアクセスを保留しているようです。",
    "library.unreachable.hint.mac": "クラウドのアプリからサインアウトしていたり、ネットワークが切れていたりすると開けないことがあります。「ファイル」アプリでこのフォルダが開けるか確かめてください。Graphium の設定は変わっていません。",
    "library.unreachable.hint.windows": "クラウドのアプリからサインアウトしていたり、ネットワークが切れていたりすると開けないことがあります。「ファイル」アプリでこのフォルダが開けるか確かめてください。Graphium の設定は変わっていません。",
    "library.unreachable.noRemote": "「ファイル」アプリで開けたら「再読み込み」を押してください。",
    "library.unreachable.reconnectTimeout": "まだ見えません。「ファイル」アプリで開けることを確かめてから「再読み込み」を押してください。",
  },
  en: {
    "settings.group.experimental.title": "Extra features",
    "welcome.saveLocationHint": "You can change the save location anytime in Settings. Choose a folder in iCloud Drive to open the same notes in Graphium on your other devices.",
    "settings.saveDir.help": "The folder where notes, media, Knowledge and app data are stored. The default folder is the Graphium folder inside On My iPad → Graphium in the Files app, and you can also see it from the Finder on a Mac. Copy the whole folder to a Mac or an external drive to move it to another device. Choose a folder in iCloud Drive to open the same notes in Graphium on your other devices.",
    "trash.permanentDeleteMessage": "This deletes it immediately and cannot be undone.",
    "aiError.localModelCapacity": "The model ran out of room for this request. In LM Studio (or your own server), raise the context length, set Max Concurrent Predictions to 1, and load the model again.",
    "aiError.localModelUnavailable": "The model did not respond. Check that it is loaded in LM Studio (or your own server) and that no other app has loaded a different model, then try again.",
    "aiError.outputTruncated": "The model's reply was cut off at its limit, probably while it was still thinking. For a model you run yourself (LM Studio and the like), raise the context length or turn thinking off; otherwise try another model.",
    "aiInfo.embeddingModelDownloading": "Downloading the model for searching by meaning (multilingual-e5-small, 136 MB) to this iPad, once. Matching text is used until it is ready. Progress is under Settings → AI → Embedding model.",
    "settings.embeddingModel.defaultLocal": "Default (on this iPad: multilingual-e5-small)",
    "settings.embeddingModel.localBgeM3": "bge-m3 (587 MB, uses a lot of memory)",
    "settings.embeddingModel.localE5Small": "multilingual-e5-small (recommended, 136 MB)",
    "settings.embeddingModel.localHelp": "An embedding model that runs on this iPad. Text never leaves the iPad, and searching by meaning works even when your AI provider cannot make embeddings (such as Anthropic). The model is downloaded once.",
    "settings.group.sendIn.title": "Send from your phone",
    "settings.group.sendIn.summary": "Photos and records taken on your phone",
    "settings.mobilePush.summary": "Bring photos taken on your phone over to this iPad.",
    "settings.mobilePush.help": "Your phone uploads captures to cloud storage; this iPad imports them from the synced folder.",
    "settings.export.help": "Export all notes… is the form for reading your notes elsewhere or handing them to another AI or tool. You pick Markdown, provenance data (PROV-JSON-LD), Knowledge pages and material files, and it comes with an index.jsonld of how the notes connect. A backup is the raw data Graphium reads back. It copies all your data, materials, memos and chats included, to a folder; set that folder as the save folder to open it (things that can be fetched again, such as AI models, are left out).",
    "startup.initFailedPermission": "Couldn't open the notes folder. iPadOS seems to be holding back access.",
    "library.unreachable.hint.mac": "This can happen when you are signed out of the cloud app or offline. Check that the folder opens in the Files app. Your Graphium settings are unchanged.",
    "library.unreachable.hint.windows": "This can happen when you are signed out of the cloud app or offline. Check that the folder opens in the Files app. Your Graphium settings are unchanged.",
    "library.unreachable.noRemote": "Once it opens in the Files app, press \"Reload\".",
    "library.unreachable.reconnectTimeout": "Still not visible. Check that it opens in the Files app, then press \"Reload\".",
  },
  ko: {
    "settings.group.experimental.title": "추가 기능",
    "welcome.saveLocationHint": "저장 위치는 설정에서 언제든 바꿀 수 있습니다. iCloud Drive의 폴더를 선택하면 다른 기기의 Graphium에서도 같은 노트를 열 수 있습니다.",
    "settings.saveDir.help": "노트, 미디어, 지식 베이스, 앱 데이터를 저장하는 폴더입니다. 기본 폴더는 파일 앱의 \"나의 iPad\" → \"Graphium\" 안의 \"Graphium\" 폴더이며, Mac의 Finder에서도 볼 수 있습니다. 폴더째 Mac이나 외장 드라이브로 복사하면 다른 기기로 옮길 수 있습니다. iCloud Drive의 폴더를 선택하면 다른 기기의 Graphium에서도 같은 노트를 열 수 있습니다.",
    "trash.permanentDeleteMessage": "즉시 삭제되며 되돌릴 수 없습니다.",
    "aiError.localModelCapacity": "모델이 이 요청을 처리할 여유가 부족했습니다. LM Studio(또는 직접 운영하는 서버)에서 컨텍스트 길이를 늘리고 Max Concurrent Predictions를 1로 설정한 뒤 모델을 다시 불러와 주세요.",
    "aiError.localModelUnavailable": "모델이 응답하지 않았습니다. LM Studio(또는 직접 운영하는 서버)에 모델이 불러와져 있는지, 다른 앱이 다른 모델을 불러오지 않았는지 확인한 뒤 다시 시도해 주세요.",
    "aiError.outputTruncated": "모델의 응답이 한도에서 잘렸습니다. 추론하는 도중에 한도를 다 쓴 것으로 보입니다. LM Studio 등으로 직접 실행하는 모델이라면 컨텍스트 길이를 늘리거나 추론(thinking)을 끄고, 그렇지 않다면 다른 모델을 써 보세요.",
    "aiInfo.embeddingModelDownloading": "의미로 검색하는 데 쓰는 모델(multilingual-e5-small, 136 MB)을 이 iPad에 한 번만 내려받고 있습니다. 끝날 때까지는 텍스트 일치로 찾습니다. 진행 상황은 설정 → AI → 임베딩 모델에서 볼 수 있습니다.",
    "settings.embeddingModel.defaultLocal": "기본값(이 iPad에서: multilingual-e5-small)",
    "settings.embeddingModel.localBgeM3": "bge-m3(587 MB, 메모리를 많이 씁니다)",
    "settings.embeddingModel.localE5Small": "multilingual-e5-small(추천, 136 MB)",
    "settings.embeddingModel.localHelp": "이 iPad에서 실행되는 임베딩 모델입니다. 텍스트가 iPad 밖으로 나가지 않으며, AI 프로바이더가 임베딩을 지원하지 않아도(Anthropic 등) 의미로 검색할 수 있습니다. 모델은 처음에 한 번만 내려받습니다.",
    "settings.group.sendIn.title": "휴대폰에서 보내기",
    "settings.group.sendIn.summary": "휴대폰으로 찍은 사진과 기록",
    "settings.mobilePush.summary": "휴대폰으로 찍은 사진을 이 iPad로 가져옵니다.",
    "settings.mobilePush.help": "휴대폰은 찍은 것을 클라우드 스토리지에 올리고, 이 iPad는 동기화 폴더에서 가져옵니다.",
    "settings.export.help": "모든 노트 내보내기…는 노트를 다른 곳에서 읽거나 다른 AI와 도구에 넘기기 위한 형식입니다. Markdown, 출처 데이터(PROV-JSON-LD), 지식 베이스 페이지, 자료 파일을 고를 수 있고, 노트 사이의 연결(index.jsonld)도 함께 들어갑니다. 백업은 Graphium이 다시 읽어 들이기 위한 원본 데이터입니다. 자료, 메모, 대화를 포함한 모든 데이터를 폴더로 복사하며, 그 폴더를 저장 위치로 지정하면 열 수 있습니다(AI 모델처럼 다시 받을 수 있는 것은 제외합니다).",
    "startup.initFailedPermission": "노트 폴더를 열지 못했습니다. iPadOS가 접근을 보류하고 있는 것 같습니다.",
    "library.unreachable.hint.mac": "클라우드 앱에서 로그아웃했거나 네트워크가 끊기면 열리지 않을 수 있습니다. '파일' 앱에서 이 폴더가 열리는지 확인해 주세요. Graphium 설정은 바뀌지 않았습니다.",
    "library.unreachable.hint.windows": "클라우드 앱에서 로그아웃했거나 네트워크가 끊기면 열리지 않을 수 있습니다. '파일' 앱에서 이 폴더가 열리는지 확인해 주세요. Graphium 설정은 바뀌지 않았습니다.",
    "library.unreachable.noRemote": "'파일' 앱에서 열리면 '다시 불러오기'를 눌러 주세요.",
    "library.unreachable.reconnectTimeout": "아직 보이지 않습니다. '파일' 앱에서 열리는지 확인한 뒤 '다시 불러오기'를 눌러 주세요.",
  },
};

export type AppleDevice = "iPad" | "iPhone";

/** いま動いている端末。iPhone の画面は自分を iPhone と名乗る（iPad はパソコンと同じ名乗り方をすることがある） */
export function detectAppleDevice(userAgent: string = typeof navigator === "undefined" ? "" : navigator.userAgent): AppleDevice {
  return /\biPhone\b/.test(userAgent) ? "iPhone" : "iPad";
}

/** iPhone では、端末の名前だけを読み替える（文の中身は iPad と同じ） */
function forDevice(text: string, device: AppleDevice): string {
  return device === "iPhone" ? text.replace(/iPadOS/g, "iOS").replace(/iPad/g, "iPhone") : text;
}

/** 辞書を iPad（または iPhone）向けに作り替える（元の辞書は変えない） */
export function toIpadDictionary(
  locale: IpadLocale,
  dict: Record<string, string>,
  device: AppleDevice = "iPad",
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, text] of Object.entries(dict)) {
    ownSet(out, key, RULES[locale].reduce((acc, [from, to]) => acc.replace(from, to), text));
  }
  Object.assign(out, IPAD_OVERRIDES[locale]);
  if (device === "iPhone") for (const key of Object.keys(out)) ownSet(out, key, forDevice(out[key]!, device));
  return out;
}
