import { describe, expect, it } from "vitest";
import {
  decodeXmlEntities,
  extractFirstXmlText,
  extractXmlBlocks,
  extractXmlElements,
  stripHtmlToPlainText,
} from "./xmlParser";

describe("xmlParser", () => {
  describe("decodeXmlEntities", () => {
    it("標準 XML 実体参照・&nbsp;・10進/16進数値文字参照（#x/#X）を安全にデコードする (AC-MD-02)", () => {
      expect(
        decodeXmlEntities(
          "A &amp; B &lt;C&gt; &quot;D&quot; &apos;E&apos;&nbsp;&#65;&#x3042;&#X3044;",
        ),
      ).toBe(`A & B <C> "D" 'E' Aあい`);
    });

    it("範囲外の数値文字参照や未知の実体参照は破損させずそのまま保持する (AC-MD-02)", () => {
      expect(decodeXmlEntities("&#x110000; &#99999999; &unknown;")).toBe(
        "&#x110000; &#99999999; &unknown;",
      );
    });
  });

  describe("extractXmlBlocks / extractXmlElements / extractFirstXmlText", () => {
    const sampleXml = `
      <rss xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcndl="http://ndl.go.jp/dcndl/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
        <channel>
          <item>
            <title><![CDATA[葬送のフリーレン & 旅の記録]]></title>
            <dc:title>葬送のフリーレン &amp; 1</dc:title>
            <dcndl:titleTranscription>ソウソウ ノ フリーレン</dcndl:titleTranscription>
            <dc:creator>山田, 鐘人</dc:creator>
            <dc:creator>アベツカサ</dc:creator>
            <dc:identifier xsi:type="dcndl:NDLBibID">030555123</dc:identifier>
            <dc:identifier xsi:type='dcndl:ISBN'>978-4-09-850180-9</dc:identifier>
            <emptyTag>   </emptyTag>
          </item>
          <item attr="second">
            <title>メダリスト</title>
          </item>
        </channel>
      </rss>
    `;

    it("<item> ブロックを複数抽出できる (AC-MD-02)", () => {
      const items = extractXmlBlocks(sampleXml, "item");
      expect(items).toHaveLength(2);
      expect(items[0]).toContain("030555123");
      expect(items[1]).toContain("メダリスト");
    });

    it("名前空間付きタグ・属性・CDATA・XML 実体参照を正しく抽出する (AC-MD-02)", () => {
      const [firstItem] = extractXmlBlocks(sampleXml, "item");

      expect(extractFirstXmlText(firstItem, "title")).toBe(
        "葬送のフリーレン & 旅の記録",
      );
      expect(extractFirstXmlText(firstItem, "dc:title")).toBe(
        "葬送のフリーレン & 1",
      );
      expect(extractFirstXmlText(firstItem, "dcndl:titleTranscription")).toBe(
        "ソウソウ ノ フリーレン",
      );
      expect(extractFirstXmlText(firstItem, "emptyTag")).toBeNull();
      expect(extractFirstXmlText(firstItem, "missingTag")).toBeNull();

      const creators = extractXmlElements(firstItem, "dc:creator");
      expect(creators.map((c) => c.text)).toEqual(["山田, 鐘人", "アベツカサ"]);

      const identifiers = extractXmlElements(firstItem, "dc:identifier");
      expect(identifiers).toEqual([
        {
          attributes: { "xsi:type": "dcndl:NDLBibID" },
          text: "030555123",
        },
        {
          attributes: { "xsi:type": "dcndl:ISBN" },
          text: "978-4-09-850180-9",
        },
      ]);
    });

    it("属性付き自己終了タグが直後の同名ブロック・要素を巻き込まない (AC-MD-02)", () => {
      const xmlWithSelfClosing = `
        <channel>
          <item attr="empty" />
          <item attr="valid">
            <dc:identifier xsi:type="dcndl:ISBN" />
            <dc:identifier xsi:type="dcndl:NDLBibID">030999888</dc:identifier>
          </item>
        </channel>
      `;

      const blocks = extractXmlBlocks(xmlWithSelfClosing, "item");
      expect(blocks).toHaveLength(1);
      expect(blocks[0]).toContain("030999888");

      const identifiers = extractXmlElements(blocks[0], "dc:identifier");
      expect(identifiers).toEqual([
        {
          attributes: { "xsi:type": "dcndl:NDLBibID" },
          text: "030999888",
        },
      ]);
    });
  });

  describe("stripHtmlToPlainText", () => {
    it("null・undefined・空文字・タグのみの入力に対して null を返す (AC-MD-04)", () => {
      expect(stripHtmlToPlainText(null)).toBeNull();
      expect(stripHtmlToPlainText(undefined)).toBeNull();
      expect(stripHtmlToPlainText("   ")).toBeNull();
      expect(stripHtmlToPlainText("<p><br/></p>")).toBeNull();
    });

    it("<br>/</p>/</div> を改行へ変換しタグ除去・実体参照デコード・3連続以上改行圧縮を行う (AC-MD-04)", () => {
      const html =
        "<p>勇者一行の<b>後日譚</b>&amp;冒険。<br>長い旅路の始まり。</p><div><br/><br/><br/>第二段落 &quot;約束&quot;</div>";
      expect(stripHtmlToPlainText(html)).toBe(
        '勇者一行の後日譚&冒険。\n長い旅路の始まり。\n\n第二段落 "約束"',
      );
    });
  });
});
