export const NDL_OPENSEARCH_MULTI_VOLUME_XML = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"
  xmlns:dc="http://purl.org/dc/elements/1.1/"
  xmlns:dcndl="http://ndl.go.jp/dcndl/terms/"
  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <channel>
    <title>葬送のフリーレン - 国立国会図書館サーチ OpenSearch</title>
    <item>
      <title>葬送のフリーレン 1</title>
      <dc:title>葬送のフリーレン 1</dc:title>
      <dcndl:titleTranscription>ソウソウ ノ フリーレン 1</dcndl:titleTranscription>
      <dc:creator>山田, 鐘人, 1985- 原作</dc:creator>
      <dc:publisher>小学館</dc:publisher>
      <dc:identifier xsi:type="dcndl:NDLBibID">030555101</dc:identifier>
    </item>
    <item>
      <title>葬送のフリーレン 第02巻</title>
      <dc:title>葬送のフリーレン 第02巻</dc:title>
      <dcndl:titleTranscription>ソウソウ ノ フリーレン ダイ2カン</dcndl:titleTranscription>
      <dc:creator>山田, 鐘人 [原作]</dc:creator>
      <dc:creator>アベツカサ 画</dc:creator>
      <dc:publisher>小学館</dc:publisher>
      <dcndl:seriesTitle>少年サンデーコミックス ; 2</dcndl:seriesTitle>
      <dc:identifier xsi:type="dcndl:NDLBibID">030555102</dc:identifier>
      <dc:identifier xsi:type="dcndl:ISBN">978-4-09-850181-6</dc:identifier>
    </item>
    <item>
      <title>葬送のフリーレン公式ファンブック</title>
      <dcndl:titleTranscription>ソウソウ ノ フリーレン コウシキ ファンブック</dcndl:titleTranscription>
      <dc:creator>山田, 鐘人 著</dc:creator>
      <dc:publisher>小学館</dc:publisher>
      <guid>https://ndlsearch.ndl.go.jp/books/R100000002-I033000999</guid>
    </item>
    <item>
      <title>   </title>
      <dc:publisher>無視されるべき不正レコード</dc:publisher>
    </item>
  </channel>
</rss>`;

export const NDL_OPENSEARCH_EDGE_CASES_XML = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"
  xmlns:dc="http://purl.org/dc/elements/1.1/"
  xmlns:dcndl="http://ndl.go.jp/dcndl/terms/"
  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <channel>
    <item>
      <title>メダリスト (1) = Medalist</title>
      <dc:creator>つるまいかだ, 1990-2099 著</dc:creator>
      <dc:identifier xsi:type="dcndl:ISBN">978-4-06-520783-3</dc:identifier>
      <link>https://ndlsearch.ndl.go.jp/books/R100000002-I030600001</link>
    </item>
    <item>
      <title>メダリスト 2</title>
      <dcndl:titleTranscription>メダリスト 2</dcndl:titleTranscription>
      <dc:publisher>講談社</dc:publisher>
      <dcndl:seriesTitle>アフタヌーンKC ; 2</dcndl:seriesTitle>
      <dc:identifier xsi:type="dcndl:ISBN">978-4-06-522253-9</dc:identifier>
    </item>
    <item>
      <title>孤立タイトル</title>
      <dcndl:titleTranscription>123</dcndl:titleTranscription>
      <dc:creator>   </dc:creator>
      <dcndl:seriesTitle> ; 1</dcndl:seriesTitle>
      <dc:identifier xsi:type="dcndl:ISBN">---</dc:identifier>
    </item>
    <item>
      <title>第1巻</title>
    </item>
  </channel>
</rss>`;

export const NDL_OPENSEARCH_EMPTY_XML = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>empty</title></channel></rss>`;
