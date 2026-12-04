# 第11弾 Railway 専用取得サービス

独立ブランチ。既存の Pages、FreeWiFi、他の Railway サービスを変更しない。

API: /health, /data.json, /jra/data.json, /offsite/data.json. 日付はJST。旧日付は返さない。取得失敗は明示。結果180秒、場外900秒。既存結果パーサーを再利用。場外競輪は公式表の当日行のみを試験取得。BTS・DASH・パルスの専用パーサー、オート結果、フロント接続、全券種検証は未完成。実データ検証前に本番切替しない。
