export const ANILIST_SUCCESS_JSON = JSON.stringify({
  data: {
    Page: {
      media: [
        {
          id: 118586,
          title: {
            native: "葬送のフリーレン",
            romaji: "Sousou no Frieren",
            english: "Frieren: Beyond Journey's End",
          },
          status: "RELEASING",
          volumes: 13,
          genres: ["Adventure", "Drama", "Fantasy"],
          tags: [
            { name: "Magic", rank: 88, isMediaSpoiler: false },
            { name: "Shounen", rank: 80, isMediaSpoiler: false },
            { name: "CustomTag", rank: 60, isMediaSpoiler: false },
            { name: "LowRankTag", rank: 59, isMediaSpoiler: false },
            { name: "HiddenSpoiler", rank: 95, isMediaSpoiler: true },
            { name: "Fantasy", rank: 90, isMediaSpoiler: false },
            { name: "  ", rank: 90, isMediaSpoiler: false },
            { rank: 90, isMediaSpoiler: false },
          ],
          staff: {
            edges: [
              {
                role: "Story",
                node: { name: { native: "山田鐘人", full: "Kanehito Yamada" } },
              },
              {
                role: "Art",
                node: { name: { native: null, full: "Tsukasa Abe" } },
              },
              {
                role: "Art",
                node: { name: { native: null, full: null } },
              },
              {
                role: "Translator",
                node: { name: { native: "翻訳者", full: "Translator" } },
              },
            ],
          },
        },
        {
          id: 200001,
          title: {
            native: null,
            romaji: "Completed Work",
            english: "Completed Work EN",
          },
          status: "FINISHED",
          volumes: 27,
          genres: ["Sci-Fi", "Mystery"],
          tags: [],
          staff: {
            edges: [
              {
                role: "Assistant",
                node: {
                  name: { native: "補助著者", full: "Assistant Author" },
                },
              },
            ],
          },
        },
        {
          id: 200002,
          title: {
            native: null,
            romaji: null,
            english: "Hiatus Work",
          },
          status: "HIATUS",
          volumes: null,
          genres: null,
          tags: null,
          staff: { edges: [] },
        },
        {
          id: 200003,
          title: {
            native: "休止作品",
            romaji: null,
            english: null,
          },
          status: "CANCELLED",
          volumes: 0,
          genres: [],
          tags: [],
          staff: null,
        },
        {
          id: 200004,
          title: {
            native: "未発表作品",
            romaji: null,
            english: null,
          },
          status: "NOT_YET_RELEASED",
          volumes: null,
          genres: [],
          tags: [],
          staff: { edges: [] },
        },
        {
          id: 200005,
          title: {
            native: "  ",
            romaji: null,
            english: null,
          },
          status: "RELEASING",
          volumes: 1,
          genres: [],
          tags: [],
          staff: { edges: [] },
        },
      ],
    },
  },
});

export const ANILIST_GRAPHQL_429_ERROR_JSON = JSON.stringify({
  data: null,
  errors: [{ message: "Too Many Requests", status: 429 }],
});

export const ANILIST_GRAPHQL_500_ERROR_JSON = JSON.stringify({
  data: null,
  errors: [
    { message: "Upstream failure", status: 502 },
    { message: "Internal error", status: 503 },
  ],
});

export const ANILIST_GRAPHQL_CLIENT_ERROR_JSON = JSON.stringify({
  data: null,
  errors: [{ message: "Validation error", status: 400 }],
});

export const ANILIST_GRAPHQL_NO_STATUS_ERROR_JSON = JSON.stringify({
  data: null,
  errors: [{ message: "Bad query" }],
});
