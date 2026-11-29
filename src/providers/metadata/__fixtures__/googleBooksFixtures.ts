export const GOOGLE_BOOKS_SUCCESS_JSON = JSON.stringify({
  kind: "books#volumes",
  totalItems: 3,
  items: [
    {
      id: "gb-vol-001",
      volumeInfo: {
        title: "葬送のフリーレン 1",
        authors: ["山田鐘人", "アベツカサ", "山田鐘人"],
        publisher: "小学館",
        description:
          "<p>魔王を倒した勇者一行の<b>その後</b>。<br>エルフの魔法使いフリーレンの旅が始まる。</p><div>&quot;人を知る旅&quot;</div>",
        industryIdentifiers: [
          { type: "ISBN_10", identifier: "4098501805" },
          { type: "ISBN_13", identifier: "978-4-09-850180-9" },
        ],
      },
    },
    {
      id: "gb-vol-002",
      volumeInfo: {
        title: "メダリスト 1",
        authors: ["つるまいかだ"],
        industryIdentifiers: [{ type: "ISBN_10", identifier: "4-06-520783-5" }],
      },
    },
    {
      id: "gb-vol-003",
      volumeInfo: {
        title: "著者識別子なし作品",
      },
    },
    {
      id: "gb-vol-004",
      volumeInfo: {
        title: "非ISBN識別子作品",
        industryIdentifiers: [{ type: "OTHER", identifier: "OCLC:12345" }],
      },
    },
    {
      id: "gb-vol-005",
      volumeInfo: {
        title: "ハイフンISBN作品",
        industryIdentifiers: [{ type: "ISBN_13", identifier: "---" }],
      },
    },
    {
      id: "gb-vol-invalid-title",
      volumeInfo: {
        title: "   ",
      },
    },
    {
      volumeInfo: {
        title: "ID未定義作品",
      },
    },
    {
      id: "gb-vol-no-info",
    },
  ],
});

export const GOOGLE_BOOKS_EMPTY_JSON = JSON.stringify({
  kind: "books#volumes",
  totalItems: 0,
});
