import { defineConfig } from 'vitepress'
import { verdictCells } from './verdict-cells'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
// @ts-ignore 型宣言の無い .mjs
import { inlineEscapedChangelog } from '../../scripts/changelog-escape.mjs'
import { parseRoadmap } from '../../scripts/roadmap-parse.mjs'

// Graphium ユーザーマニュアル。GitHub Pages の /Graphium/manual/ 配下に
// deploy.yml が dist/manual/ としてコピーして公開する（アプリ本体の vite build とは独立）。
// 英語がデフォルト、日本語は /ja/ 配下（アプリ本体の i18n 方針と同じ）。

// 機能ロードマップの月（`## 題 {#m-YYYY-MM}`）をサイドバーの子項目にする。正は roadmap.md
function roadmapMonths(file: string, base: string) {
  const text = fs.readFileSync(fileURLToPath(new URL(file, import.meta.url)), 'utf8')
  return parseRoadmap(text).months.map((m: { title: string; id: string }) => ({
    text: m.title,
    link: `${base}#${m.id}`,
  }))
}

const enSidebar = [
  {
    text: 'Introduction',
    items: [
      { text: 'What is Graphium?', link: '/' },
      { text: 'Getting started', link: '/getting-started' },
      { text: 'Example notes', link: '/examples' },
      { text: 'Security', link: '/security' },
    ],
  },
  {
    text: 'Everyday Use',
    items: [
      { text: 'Notes & editor', link: '/notes-and-editor' },
      { text: 'Voice notes', link: '/voice-notes' },
      { text: 'Materials & citations', link: '/materials-and-citations' },
      { text: 'Mobile capture', link: '/mobile' },
      { text: 'Web clip', link: '/web-clip' },
      { text: 'Instruments & robots', link: '/instruments' },
    ],
  },
  {
    text: 'Going Further',
    items: [
      { text: 'Labels & provenance', link: '/labels-and-provenance' },
      { text: 'Using it as a lab notebook', link: '/lab-notebook' },
      { text: 'Setting up AI', link: '/ai-setup' },
      { text: 'AI usage and free tiers', link: '/ai-usage-limits' },
      { text: 'Chat & Ask (⌘K / Ctrl+K)', link: '/ai-chat-and-ask' },
      { text: 'How search works', link: '/how-search-works' },
      { text: 'Knowledge layer', link: '/knowledge-layer' },
      { text: 'World grounding', link: '/ai-grounding' },
    ],
  },
  {
    text: 'Platforms & Data',
    items: [
      { text: 'Desktop app', link: '/desktop-app' },
      { text: 'Storage & sync', link: '/storage-and-sync' },
      { text: 'How your data is shaped', link: '/data-structure' },
      { text: 'Connecting an AI assistant (MCP)', link: '/mcp-server' },
    ],
  },
  {
    text: 'Reference',
    items: [
      { text: 'Settings', link: '/settings' },
      { text: 'Keyboard shortcuts', link: '/shortcuts' },
      { text: 'FAQ', link: '/faq' },
      {
        text: 'Feature roadmap',
        link: '/roadmap',
        collapsed: true,
        items: roadmapMonths('../roadmap.md', '/roadmap'),
      },
      { text: 'Release history', link: '/release-history' },
    ],
  },
  {
    text: 'Evaluations',
    collapsed: true,
    items: [
      { text: 'About these evaluations', link: '/evaluations/' },
      {
        text: 'Answers and search',
        collapsed: true,
        items: [
          { text: 'Chat answers and search (summary)', link: '/evaluations/answers-and-search' },
          {
            text: 'Earlier records',
            collapsed: true,
            items: [
              { text: 'A long attached file', link: '/evaluations/long-attached-material' },
              { text: 'The Trusted mark', link: '/evaluations/trusted-sources-in-chat' },
              { text: 'How much of a table to index', link: '/evaluations/table-search-limit' },
              { text: 'Asking another AI about past conversations', link: '/evaluations/ai-conversation-recall' },
              { text: 'What reaches the AI', link: '/evaluations/what-reaches-the-ai' },
              { text: 'Research before answering', link: '/evaluations/research-before-answering' },
              { text: 'Provenance tools', link: '/evaluations/provenance-tools' },
              { text: 'Many connected tools', link: '/evaluations/many-connected-tools' },
              { text: 'A long title list', link: '/evaluations/long-title-list' },
              { text: 'Embedding models', link: '/evaluations/embedding-models' },
              { text: 'Long sources in windows', link: '/evaluations/long-sources' },
            ],
          },
        ],
      },
      {
        text: 'Knowledge',
        collapsed: true,
        items: [
          { text: 'Building knowledge (summary)', link: '/evaluations/knowledge' },
          {
            text: 'Earlier records',
            collapsed: true,
            items: [
              { text: 'World grounding and search results', link: '/evaluations/world-check-search-results' },
              { text: 'The value of claims and insights', link: '/evaluations/claims-and-insights-value' },
              { text: 'Observation conditions', link: '/evaluations/observation-conditions' },
              { text: 'Rule frames', link: '/evaluations/rule-frames' },
              { text: 'Gaps in the Full check', link: '/evaluations/lint-gap-coverage' },
              { text: 'Insights from AI conversations', link: '/evaluations/ai-conversation-claims' },
              { text: 'Source passages behind sentences', link: '/evaluations/sentence-passages' },
              { text: 'Claims within the note', link: '/evaluations/claim-scope' },
              { text: 'Reinforcing existing insights', link: '/evaluations/insight-reinforcement' },
              { text: 'Merging pages by thing', link: '/evaluations/merging-pages-by-thing' },
              { text: 'Topic granularity', link: '/evaluations/topic-granularity' },
            ],
          },
        ],
      },
      {
        text: 'Choosing a model',
        collapsed: true,
        items: [
          { text: 'Choosing a model (summary)', link: '/evaluations/choosing-a-model' },
          {
            text: 'Earlier records',
            collapsed: true,
            items: [
              { text: 'How the open models differ', link: '/evaluations/hosted-models-differences' },
              { text: 'Hosted open models by name', link: '/evaluations/hosted-models-by-name' },
              { text: 'gemma on a lab workstation', link: '/evaluations/workstation-gemma' },
              { text: 'Cloud and local models by feature', link: '/evaluations/cloud-and-local-models-by-feature' },
              { text: 'Open models by feature', link: '/evaluations/open-models-by-feature' },
              { text: 'Model size by feature', link: '/evaluations/model-tiers-by-feature' },
              { text: 'A local model as the default', link: '/evaluations/local-models-as-default' },
            ],
          },
        ],
      },
      {
        text: 'Papers and plans',
        collapsed: true,
        items: [
          { text: 'Procedures and plans from papers (summary)', link: '/evaluations/papers-and-plans' },
          {
            text: 'Earlier records',
            collapsed: true,
            items: [
              { text: 'What an amount or a time belongs to', link: '/evaluations/value-owner-wording' },
              { text: 'Skills in procedure extraction', link: '/evaluations/skills-in-procedure-extraction' },
              { text: 'Checking where a plan comes from', link: '/evaluations/plan-grounding-check' },
              { text: 'Extraction accuracy by meaning', link: '/evaluations/extraction-accuracy-by-meaning' },
              { text: 'Procedures from papers', link: '/evaluations/papers-to-procedures' },
            ],
          },
        ],
      },
      {
        text: 'Importing images and data',
        collapsed: true,
        items: [
          { text: 'Photos, paper and text recognition (summary)', link: '/evaluations/images-and-paper' },
          {
            text: 'Earlier records',
            collapsed: true,
            items: [
              { text: 'Pages from a video of a notebook', link: '/evaluations/notebook-video-pages' },
              { text: 'Text recognition of scanned older papers', link: '/evaluations/scanned-paper-ocr' },
              { text: 'Labels inside figures', link: '/evaluations/ocr-figure-labels' },
              { text: 'Finding a transcribed line on the photo', link: '/evaluations/handwriting-line-position' },
              { text: 'Notes on the printed Operations graph', link: '/evaluations/paper-plan-graph-notes' },
              { text: 'Notes on the printed step diagram', link: '/evaluations/paper-diagram-notes' },
              { text: 'Putting handwriting on paper back where it was written', link: '/evaluations/paper-notes-placement' },
              { text: 'OCR engines', link: '/evaluations/ocr-engines' },
              { text: 'Large data tables', link: '/evaluations/large-data-tables' },
            ],
          },
        ],
      },
      {
        text: 'Voice input',
        collapsed: true,
        items: [
          { text: 'Voice input and voice notes (summary)', link: '/evaluations/voice' },
          {
            text: 'Earlier records',
            collapsed: true,
            items: [
              { text: 'Asking for summaries and merges', link: '/evaluations/summary-and-merge-prompts' },
              { text: 'Hearing short reply words when writing by voice', link: '/evaluations/voice-reply-hearing' },
              { text: 'Telling questions to the AI from records when writing by voice', link: '/evaluations/voice-ask-routing' },
              { text: 'Fewer records sent to the chat when writing by voice', link: '/evaluations/voice-ask-mistakes' },
              { text: 'Telling dictation from requests when writing by voice', link: '/evaluations/voice-writing-turn' },
              { text: 'Sorting voice records into steps', link: '/evaluations/voice-step-routing' },
              { text: 'Short voice-note summaries', link: '/evaluations/voice-note-summary-shape' },
              { text: 'Hints for voice input', link: '/evaluations/voice-input-hints' },
            ],
          },
        ],
      },
      {
        text: 'Speed and memory',
        collapsed: true,
        items: [
          { text: 'Speed, memory and large data (summary)', link: '/evaluations/speed-and-memory' },
          {
            text: 'Earlier records',
            collapsed: true,
            items: [
              { text: 'Memory of the search index', link: '/evaluations/search-index-memory' },
              { text: 'Memory while tidying up', link: '/evaluations/embedding-memory' },
            ],
          },
        ],
      },
    ],
  },
]

const jaSidebar = [
  {
    text: 'はじめに',
    items: [
      { text: 'Graphium とは', link: '/ja/' },
      { text: 'はじめる', link: '/ja/getting-started' },
      { text: '見本集', link: '/ja/examples' },
      { text: 'セキュリティのしくみ', link: '/ja/security' },
    ],
  },
  {
    text: '日常の使い方',
    items: [
      { text: 'ノートとエディタ', link: '/ja/notes-and-editor' },
      { text: '音声ノート', link: '/ja/voice-notes' },
      { text: '素材と引用', link: '/ja/materials-and-citations' },
      { text: 'スマホでの記録', link: '/ja/mobile' },
      { text: 'Web クリップ', link: '/ja/web-clip' },
      { text: '装置・ロボットから', link: '/ja/instruments' },
    ],
  },
  {
    text: 'さらに先へ',
    items: [
      { text: 'ラベルと来歴', link: '/ja/labels-and-provenance' },
      { text: '実験ノートとして使う', link: '/ja/lab-notebook' },
      { text: 'AI のセットアップ', link: '/ja/ai-setup' },
      { text: 'AI の使用量と無料枠', link: '/ja/ai-usage-limits' },
      { text: 'チャットと Ask (⌘K / Ctrl+K)', link: '/ja/ai-chat-and-ask' },
      { text: '検索のしくみ', link: '/ja/how-search-works' },
      { text: 'ナレッジ層', link: '/ja/knowledge-layer' },
      { text: '世界照合', link: '/ja/ai-grounding' },
    ],
  },
  {
    text: '環境とデータ',
    items: [
      { text: 'デスクトップアプリ', link: '/ja/desktop-app' },
      { text: '保存と同期', link: '/ja/storage-and-sync' },
      { text: 'データの形', link: '/ja/data-structure' },
      { text: 'AI アシスタントから使う (MCP)', link: '/ja/mcp-server' },
    ],
  },
  {
    text: 'リファレンス',
    items: [
      { text: '設定', link: '/ja/settings' },
      { text: 'キーボードショートカット', link: '/ja/shortcuts' },
      { text: 'よくある質問', link: '/ja/faq' },
      {
        text: '機能ロードマップ',
        link: '/ja/roadmap',
        collapsed: true,
        items: roadmapMonths('../ja/roadmap.md', '/ja/roadmap'),
      },
      { text: 'リリース履歴', link: '/ja/release-history' },
    ],
  },
  {
    text: '検証の記録',
    collapsed: true,
    items: [
      { text: 'この記録について', link: '/ja/evaluations/' },
      {
        text: '答えと検索',
        collapsed: true,
        items: [
          { text: 'チャットの答えと検索（まとめ）', link: '/ja/evaluations/answers-and-search' },
          {
            text: '元の記録',
            collapsed: true,
            items: [
              { text: '長い資料を添えたとき', link: '/ja/evaluations/long-attached-material' },
              { text: '「信頼できる」の印', link: '/ja/evaluations/trusted-sources-in-chat' },
              { text: '表を検索に載せる量', link: '/ja/evaluations/table-search-limit' },
              { text: '過去の会話のことを別の AI に聞く', link: '/ja/evaluations/ai-conversation-recall' },
              { text: 'AI に届くもの', link: '/ja/evaluations/what-reaches-the-ai' },
              { text: 'じっくり調べてから答える', link: '/ja/evaluations/research-before-answering' },
              { text: '来歴の道具', link: '/ja/evaluations/provenance-tools' },
              { text: 'つないだツールが多いとき', link: '/ja/evaluations/many-connected-tools' },
              { text: '題の一覧が長いとき', link: '/ja/evaluations/long-title-list' },
              { text: '埋め込みモデル', link: '/ja/evaluations/embedding-models' },
              { text: '長い資料を窓で読む', link: '/ja/evaluations/long-sources' },
            ],
          },
        ],
      },
      {
        text: 'ナレッジ',
        collapsed: true,
        items: [
          { text: 'ナレッジの作り方（まとめ）', link: '/ja/evaluations/knowledge' },
          {
            text: '元の記録',
            collapsed: true,
            items: [
              { text: '世界照合と検索結果', link: '/ja/evaluations/world-check-search-results' },
              { text: '知見と洞察の値打ち', link: '/ja/evaluations/claims-and-insights-value' },
              { text: '観測の条件', link: '/ja/evaluations/observation-conditions' },
              { text: '規則の構造', link: '/ja/evaluations/rule-frames' },
              { text: 'フル点検の「穴」', link: '/ja/evaluations/lint-gap-coverage' },
              { text: 'AI との会話から知見を作る', link: '/ja/evaluations/ai-conversation-claims' },
              { text: '文ごとに元の一節を控える', link: '/ja/evaluations/sentence-passages' },
              { text: '知見の範囲', link: '/ja/evaluations/claim-scope' },
              { text: '既存の洞察への支持追加', link: '/ja/evaluations/insight-reinforcement' },
              { text: 'もの単位にまとめる', link: '/ja/evaluations/merging-pages-by-thing' },
              { text: 'トピックの粒度', link: '/ja/evaluations/topic-granularity' },
            ],
          },
        ],
      },
      {
        text: 'モデルの選び方',
        collapsed: true,
        items: [
          { text: 'AI モデルの選び方（まとめ）', link: '/ja/evaluations/choosing-a-model' },
          {
            text: '元の記録',
            collapsed: true,
            items: [
              { text: '公開モデルの差が見える題材で', link: '/ja/evaluations/hosted-models-differences' },
              { text: '公開モデルをモデル名ごとに', link: '/ja/evaluations/hosted-models-by-name' },
              { text: '研究室のワークステーションの gemma', link: '/ja/evaluations/workstation-gemma' },
              { text: 'クラウド・手元のモデルと AI 機能', link: '/ja/evaluations/cloud-and-local-models-by-feature' },
              { text: '公開モデルと AI 機能', link: '/ja/evaluations/open-models-by-feature' },
              { text: 'AI 機能とモデルの大きさ', link: '/ja/evaluations/model-tiers-by-feature' },
              { text: '手元のモデルを既定に', link: '/ja/evaluations/local-models-as-default' },
            ],
          },
        ],
      },
      {
        text: '論文と計画',
        collapsed: true,
        items: [
          { text: '論文から手順と計画を作る（まとめ）', link: '/ja/evaluations/papers-and-plans' },
          {
            text: '元の記録',
            collapsed: true,
            items: [
              { text: '量や時間の付き先', link: '/ja/evaluations/value-owner-wording' },
              { text: '分野のスキルと手順の抽出', link: '/ja/evaluations/skills-in-procedure-extraction' },
              { text: '計画の根拠の照合', link: '/ja/evaluations/plan-grounding-check' },
              { text: '意味で測り直した抽出の精度', link: '/ja/evaluations/extraction-accuracy-by-meaning' },
              { text: '論文から手順を取る', link: '/ja/evaluations/papers-to-procedures' },
            ],
          },
        ],
      },
      {
        text: '画像とデータの取り込み',
        collapsed: true,
        items: [
          { text: '写真・紙・文字認識（まとめ）', link: '/ja/evaluations/images-and-paper' },
          {
            text: '元の記録',
            collapsed: true,
            items: [
              { text: 'めくって撮った動画からページを取り出す', link: '/ja/evaluations/notebook-video-pages' },
              { text: 'スキャンした古い論文の文字認識', link: '/ja/evaluations/scanned-paper-ocr' },
              { text: '図の中のラベル', link: '/ja/evaluations/ocr-figure-labels' },
              { text: '書き起こした行を写真の中で示す', link: '/ja/evaluations/handwriting-line-position' },
              { text: '印刷した工程グラフへの書き込み', link: '/ja/evaluations/paper-plan-graph-notes' },
              { text: '印刷したステップの図への書き込み', link: '/ja/evaluations/paper-diagram-notes' },
              { text: '紙の手書きを書いた場所と表のセルへ', link: '/ja/evaluations/paper-notes-placement' },
              { text: 'OCR エンジンの比較', link: '/ja/evaluations/ocr-engines' },
              { text: '大きなデータ表', link: '/ja/evaluations/large-data-tables' },
            ],
          },
        ],
      },
      {
        text: '声の入力',
        collapsed: true,
        items: [
          { text: '声の入力と音声ノート（まとめ）', link: '/ja/evaluations/voice' },
          {
            text: '元の記録',
            collapsed: true,
            items: [
              { text: 'まとめと統合の頼み方', link: '/ja/evaluations/summary-and-merge-prompts' },
              { text: '声で書くときの短い返事の聞き取り', link: '/ja/evaluations/voice-reply-hearing' },
              { text: '声で書くときの AI への質問と記録の見分け', link: '/ja/evaluations/voice-ask-routing' },
              { text: '声で書くとき、記録がチャットへ渡るのを減らす', link: '/ja/evaluations/voice-ask-mistakes' },
              { text: '声で書くときの書き取りと頼みごとの見分け', link: '/ja/evaluations/voice-writing-turn' },
              { text: '声の記録のステップへの振り分け', link: '/ja/evaluations/voice-step-routing' },
              { text: '音声ノートの短い要約', link: '/ja/evaluations/voice-note-summary-shape' },
              { text: '声の入力のヒント', link: '/ja/evaluations/voice-input-hints' },
            ],
          },
        ],
      },
      {
        text: '速さとメモリ',
        collapsed: true,
        items: [
          { text: '速さ・メモリ・大きなデータ（まとめ）', link: '/ja/evaluations/speed-and-memory' },
          {
            text: '元の記録',
            collapsed: true,
            items: [
              { text: '検索インデックスのメモリ', link: '/ja/evaluations/search-index-memory' },
              { text: '整える最中のメモリ', link: '/ja/evaluations/embedding-memory' },
            ],
          },
        ],
      },
    ],
  },
]

export default defineConfig({
  base: '/Graphium/manual/',
  markdown: {
    config: (md) => {
      md.use(verdictCells)
    },
  },
  // CHANGELOG は PR タイトル由来なので、取り込む前にコードの外の生 HTML をエスケープする（XSS 対策）
  vite: {
    plugins: [
      {
        name: 'escape-changelog-include',
        enforce: 'pre',
        transform(code: string, id: string) {
          // CHANGELOG の include を含むすべての .md が対象（ファイル名では絞らない）
          if (!id.endsWith('.md') || !/<!--@include:[^>]*CHANGELOG\.md/.test(code)) return null
          const changelog = fileURLToPath(new URL('../../CHANGELOG.md', import.meta.url))
          const out = inlineEscapedChangelog(code, () => fs.readFileSync(changelog, 'utf8'))
          // 置き換えが効かず生の include が残ると、エスケープ無しで取り込まれるため失敗させる
          if (/<!--@include:[^>]*CHANGELOG\.md/.test(out)) {
            throw new Error(`${id} の CHANGELOG include をエスケープ済みに置き換えられませんでした`)
          }
          return out
        },
      },
    ],
  },
  title: 'Graphium Manual',
  description:
    'How to use Graphium — features, workflows, and reference for the AI-native notebook that keeps track of how your ideas came to be.',
  lastUpdated: true,
  head: [
    ['link', { rel: 'icon', href: '/Graphium/manual/favicon.ico?v=2' }],
    ['link', { rel: 'apple-touch-icon', sizes: '180x180', href: '/Graphium/manual/apple-touch-icon.png?v=2' }],
  ],

  locales: {
    root: {
      label: 'English',
      lang: 'en-US',
      themeConfig: {
        nav: [
          { text: 'Graphium Home', link: 'https://kumagallium.github.io/Graphium/' },
          { text: 'Open the App', link: 'https://kumagallium.github.io/Graphium/app/' },
          { text: 'Releases', link: 'https://github.com/kumagallium/Graphium/releases' },
        ],
        sidebar: enSidebar,
        lastUpdated: { text: 'Last updated' },
      },
    },
    ja: {
      label: '日本語',
      lang: 'ja-JP',
      link: '/ja/',
      description:
        'Graphium の使い方 — 機能・ワークフロー・リファレンス。ひらめきの出どころを辿れる AI 時代のノートアプリ。',
      themeConfig: {
        nav: [
          { text: 'Graphium ホーム', link: 'https://kumagallium.github.io/Graphium/' },
          { text: 'アプリを開く', link: 'https://kumagallium.github.io/Graphium/app/' },
          { text: 'リリース', link: 'https://github.com/kumagallium/Graphium/releases' },
        ],
        sidebar: jaSidebar,
        outline: { level: [2, 3], label: 'このページの内容' },
        lastUpdated: { text: '最終更新' },
        docFooter: { prev: '前のページ', next: '次のページ' },
        darkModeSwitchLabel: '外観',
        lightModeSwitchTitle: 'ライトモードに切り替え',
        darkModeSwitchTitle: 'ダークモードに切り替え',
        sidebarMenuLabel: 'メニュー',
        returnToTopLabel: 'トップへ戻る',
        langMenuLabel: '言語を切り替え',
      },
    },
  },

  themeConfig: {
    logo: { light: '/logo.png', dark: '/logo-light.png', alt: 'Graphium' },
    socialLinks: [{ icon: 'github', link: 'https://github.com/kumagallium/Graphium' }],
    search: {
      provider: 'local',
      options: {
        locales: {
          ja: {
            translations: {
              button: { buttonText: '検索', buttonAriaLabel: '検索' },
              modal: {
                displayDetails: '詳細を表示',
                resetButtonTitle: '検索をリセット',
                backButtonTitle: '閉じる',
                noResultsText: '見つかりませんでした',
                footer: {
                  selectText: '選択',
                  navigateText: '移動',
                  closeText: '閉じる',
                },
              },
            },
          },
        },
      },
    },
    outline: { level: [2, 3] },
    footer: {
      message: 'Released under the Apache License 2.0.',
      copyright: 'Copyright © 2025-present Masaya Kumagai',
    },
  },
})
