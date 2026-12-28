// create_note と propose_note_revision に共通の、参考文献の引数と書き方の説明
import { z } from "zod";
import { MAX_ARG_NAME } from "./input-limits";

export const CITATIONS_HOWTO =
  "資料を根拠にした文には出典を付ける: 資料を citations に並べ、本文の文末に [[cite:1]]（citations の 1 番目）と書く。" +
  "保存すると本文は [1] の番号になり、末尾の References に番号つきの一覧ができる。一覧を自分で本文に書かない。";

export const citationsSchema = z
  .array(
    z.object({
      id: z.string().max(MAX_ARG_NAME).optional().describe("Graphium のノート・ページの id（実在すれば @リンクになる）"),
      url: z.string().max(2000).optional().describe("外のページのアドレス（http / https。Notion・論文・Web など）"),
      title: z.string().max(MAX_ARG_NAME).optional().describe("一覧に出す資料の題（外の資料では必ず付ける）"),
    }),
  )
  .max(200)
  .optional()
  .describe("根拠にした資料の並び。この順に 1 から数え、本文では [[cite:1]] のように指す。id・url・title のどれか 1 つは要る");
