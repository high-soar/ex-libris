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
      id: "gb-vol-invalid-title",
      volumeInfo: {
        title: "   ",
      },
    },
    {
      id: "  ",
      volumeInfo: {
        title: "ID欠落作品",
      },
    },
  ],
});

export const GOOGLE_BOOKS_EMPTY_JSON = JSON.stringify({
  kind: "books#volumes",
  totalItems: 0,
});
