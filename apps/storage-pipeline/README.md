# 單一媒體來源轉檔 worker

此 worker 接收一筆明確指定的本機 WAV 工作描述，在 S3 主機實際產生 AAC（256 kbit/s）與 Opus（96 kbit/s）衍生檔。它銜接既有 storage-pipeline 的轉檔計畫，不列舉儲存桶。

## 執行

由已有權限的上游準備單一來源快照與 SHA-256，將工作描述放在私人檔案中：

```json
{
  "bucket": "private-media",
  "key": "inbox/recording.wav",
  "sourcePath": "/private/incoming/recording.wav",
  "sourceSha256": "以實際來源的64位小寫SHA256取代",
  "outputRoot": "/private/derived"
}
```

```sh
node apps/storage-pipeline/scripts/transcode-one.mjs /private/jobs/job.json
```

來源及輸出目錄必須為絕對路徑。輸出目錄只允許執行帳號存取（0700），輸出檔案及收據為0600；父目錄須已存在。來源不可為符號連結，原始檔以唯讀方式開啟。每次作業先複製並比對指定SHA-256，對私人快照進行轉檔。

輸出子目錄名稱由儲存桶、物件鍵及來源雜湊共同決定。相同來源重複或同時送出會回報 `output-exists`，保留既有成果。不同來源內容產生不同子目錄。物件鍵只寫入收據，不直接用作本機檔案路徑。

## 完成條件

同一子目錄需存在 `receipt.json` 才是完整交付；不得只以音檔存在判定完成。兩份衍生檔均完成 FFmpeg 編碼、FFprobe 格式／編碼／聲道／時長校驗、SHA-256 與檔案大小紀錄後，才以不可覆寫的連結建立收據。

直接使用 `transcode-one.mjs` 時，正常例外失敗會清除本次獨占建立的未完成作業目錄。程序被強制終止或主機關機時，可能留下沒有收據的私人目錄；此類目錄不能交付，也不由重試作業自動刪除。應先核對現場程序及來源，再由營運清理或改用新的私人輸出根目錄。

收據固定包含 `keepOriginal: true`、`publishAllowed: false`。轉檔完成不表示文化、著作權或公開權利核定。後續上傳、公開或撤權仍交由既有權利與媒體交付流程；worker 不修改任何既有儲存物件、ACL 或公開索引。

## 執行限制

- 僅接受非隔離區的合法 WAV 物件鍵；非WAV、歧義路徑、未提供來源SHA-256均拒絕。
- FFmpeg／FFprobe僅允許 `file,pipe` 協定，不建立網路來源。
- FFmpeg解碼及編碼限制單執行緒，移除輸入媒體自帶的中繼資料，不覆寫目的檔。
- 預設來源上限512MiB、每個衍生檔上限256MiB、來源時長上限6小時、每次外部程序上限15分鐘；可在工作描述的 `limits` 明確調整正整數限制。格式與時長檢查會拒絕因容量限制而截斷的輸出。
- CLI工作描述上限16KiB；程序診斷不輸出來源中繼資料或私人路徑至錯誤收據。

## 驗證

```sh
node --test tests/storage-pipeline.test.mjs tests/storage-revocation-boundaries.test.mjs tests/storage-transcode-boundaries.test.mjs apps/storage-pipeline/tests/storage-pipeline.test.mjs
nice -n 10 ionice -c3 node --test --test-concurrency=1 apps/storage-pipeline/tests/transcode-worker.e2e.mjs
```

E2E需本機FFmpeg及FFprobe，使用暫存目錄內合成WAV；不需要S3憑證，不使用真人音檔或公開文化資產。測試包含CLI實轉、完整性、私有權限、原檔保留、第二個編碼器失敗、同來源併發、輸入／輸出容量及時長限制。

單檔 worker 與下述持久佇列同屬既有 storage-pipeline。`eng-30-04` 的實際上傳事件、授權後入桶／公開交付、隔離物件移動與撤權快取失效仍須後續整合驗收。

## 持久轉檔佇列

Migration `046-private-transcode-queue.sql` 擴充既有 `platform_jobs.queue`，沒有建立第二套佇列。新工作使用 `kind=transcode` 與 `media_identity`，來源桶／物件鍵／SHA-256／固定編碼版本構成冪等識別；同一識別的來源路徑或重試上限不同會拒絕，避免悄悄改寫已排程或已完成的工作。

### 資料庫角色與入口

- `pinu_media_producer`：只能 `enqueue_transcode` 與 `transcode_status`。
- `pinu_media_worker`：只能領取、續租、完成及回報失敗。
- 兩個角色均為 `NOLOGIN`，具有目前資料庫的明確 CONNECT 權限（migration 002 已撤回 PUBLIC CONNECT）；部署時由既有安全憑證機制授予實際服務帳號角色；程式不建立正式登入憑證。
- `pinu_identity_runtime` 仍可用既有函式處理其他工作種類與既有舊版 transcode 列，但不能直接讀寫佇列表、領取或完成新 lease 工作。新的 transcode 提交必須走專用 producer。
- SQL 值透過 `pg` 的參數綁定傳遞；`pg` 沿用平台現有 API 的固定相依版本。

`PINU_MEDIA_DATABASE_URL` 由執行環境安全注入。producer 與 worker 應使用各自服務帳號，資料庫網路／TLS 設定依既有部署規範保留；不要將連線字串放入工作 JSON、CLI 參數、Git 或一般日誌。

工作描述只有四個欄位：`bucket`、`key`、`sourcePath`、`sourceSha256`。來源路徑是 S3 已授權上游準備的本機快照；這個內部入口不接受前台會員任意指定主機路徑。`outputRoot` 與處理限制由 worker 配置，不隨入列 payload 傳送。

```sh
node apps/storage-pipeline/scripts/transcode-queue.mjs enqueue /private/jobs/job.json
node apps/storage-pipeline/scripts/transcode-queue.mjs run-once /private/incoming /private/derived s3-worker-1
node apps/storage-pipeline/scripts/transcode-queue.mjs status 123
```

`run-once` 每次最多處理一筆；沒有工作回報 `idle`。來源根與輸出根須為不同且互不包含的 0700 目錄，工作來源須實際位於指定來源根內，符號連結與不安全目錄會拒絕。CLI 僅輸出識別、狀態及雜湊，不輸出來源路徑、內容或資料庫憑證。常駐服務由 [media-worker部署規格](../../deploy/media-worker/README.md) 管理，使用同一函式與資料庫租約；桶事件接線與公開交付仍需獨立驗證。

### 領取、重啟與完成條件

領取使用 PostgreSQL `FOR UPDATE SKIP LOCKED`，每次原子增加 attempt，產生新的 UUID token 與期限。預設 lease 120 秒，worker 每三分之一期間續租。若續租失敗或 token 被接管，worker 中止正在執行的 FFmpeg，舊 token 的完成、續租或失敗提交都無效。

每次嘗試使用 `job-<id>-<token>` 私人目錄。程序被強制終止後，到期的工作可由下一個 worker 接管；舊私人目錄保留供稽核，新嘗試不覆寫它。到達重試上限則轉為 `failed`；一般錯誤依 attempt 以 30 秒倍數退避。強制終止不需先刪除舊目錄才能恢復。

完成前會重新開啟收據與兩個衍生物，核對檔案權限、雜湊、大小、工作來源與編碼格式欄位。檔案與目錄項目同步到儲存裝置後，資料庫同一筆原子操作核對有效 token、期限與完整雙輸出收據，再同時記錄 delivery 與 `done`。完成回覆遺失時，CLI 回報 `completion-unconfirmed`，由 producer 查詢持久狀態；相同 token 與完全相同 delivery 的重送可冪等確認。

**佇列消費端必須以資料庫 `done` 及其已提交 delivery 為準。** 單獨存在的 `receipt.json`、已到期工作或被中止的舊嘗試都不能視為佇列完成。所有收據固定 `publishAllowed:false`；done 只表示私人轉檔完成，不授予公開權利。未被採用的私人嘗試之保留期限及清理屬營運後續，不由重試程序刪除。

### 佇列整合驗證

```sh
node --test tests/storage-queue.test.mjs
python3 apps/storage-pipeline/scripts/queue-e2e.py /existing/private/validation-stage
```

整合驗證 stage 須已有與平台相同版本的 `pg` 相依套件。本機須有固定 PostgreSQL／PostGIS 映像（預設 `postgis-verify:local`，可用 `PINU_QUEUE_POSTGIS_IMAGE` 指定已存在映像）、Docker、FFmpeg／FFprobe。腳本只建立自己的限量容器、loopback port 及合成音訊，結束時刪除容器與暫時憑證。測試採用實際 migration 030 與 046，030 的非佇列前置表使用明示的最小 fixture；此結果不是全站 001–046 遷移或正式資料匯入驗收。

驗證涵蓋實際兩 worker 競爭、producer 冪等與衝突、最小角色權限、舊工作種類相容、雙輸出收據限制、過期 token、編碼失敗後新程序重試、SIGKILL 後恢復、續租失敗取消 FFmpeg、產物被改寫、真實提交後模擬回覆遺失、重試耗盡與來源根限制。

### 完整 schema 相容驗證

`queue-full-schema-e2e.py` 另提供完整空白 schema 驗證。它以獨有 internal Docker network、無公開 port 的 PostgreSQL 與工具容器，順序執行目前完整 `001–041`、`045`、`046` 共 43 份 migration。角色／表／函式均來自正式 migration，沒有最小前置表替代。再執行原 030 的六項資料庫回歸、真實 LOGIN 服務角色的權限測試及相同 FFmpeg 佇列 E2E。

```sh
python3 apps/storage-pipeline/scripts/queue-full-schema-e2e.py \
  --stage /private/full-schema-queue-validation \
  --dependencies /existing/locked/node_modules \
  --database-image sha256:已核對的PostGIS映像ID \
  --tool-image sha256:已核對含FFmpeg的工具映像ID
```

映像必須預先存在且為完整 SHA-256 ID，不自動拉取。工具容器使用已有 Node 執行檔、鎖定的 pg 相依套件、非 root UID、read-only 檔案系統、tmpfs 與限量 CPU／RAM，不安裝主機套件。工具容器的 `/tmp` 明確允許執行測試故障注入腳本；這不修改正式 worker 或來源目錄權限。僅使用合成音訊與測資，完整 schema 相容結果仍不等於正式資料匯入、API 部署或公開媒體發布。

## 讀取權限邊界與縮圖（V3.2 Batch 2，S3）

- `src/read-access.mjs`：公開／私人讀取的 fail-closed 判定（純函式，不讀儲存、不回傳內容）。私人未授權為 403；不存在物件不論是否授權皆為 404，不洩漏存在性；未知可見性一律拒絕。測試見 `tests/read-access.test.mjs`。
- `src/thumbnail.mjs`：以 FFmpeg 6.1.1 從已驗證的本機快照產生 320x320 bounding box JPEG 縮圖（維持長寬比、不覆寫、不帶中繼資料），輸出經 FFprobe 驗證（mjpeg、尺寸、SHA-256）。僅接受影片（mp4/webm）與圖片（jpg/png/webp/gif）；音訊、文字、損毀或缺失來源皆以乾淨錯誤碼失敗且不產生假輸出。測試使用合成 fixture（lavfi testsrc2／color），見 `tests/thumbnail.test.mjs`。

```sh
node --test apps/storage-pipeline/tests/read-access.test.mjs apps/storage-pipeline/tests/thumbnail.test.mjs
```

## 縮圖儲存與交付（V3.2 Batch 3，S3）

- `src/thumbnail-delivery.mjs`：`storeThumbnail` 將合成 fixture 物件快照（複製並驗證來源 SHA-256）後以 Batch 2 `generateThumbnail` 產生縮圖，存入本機 test store；`deliverThumbnail` 經既有 `authorizeRead` fail-closed 判定後才回傳已驗證的縮圖位元組。儲存沿用 transcode worker 的 `receipt.json` 慣例（schema 1、state `ready`、`keepOriginal: true`、`publishAllowed: false`），不另立索引 schema；收據另記 `visibility`（記錄來源物件可見性；不代表衍生檔已獲發布授權）與 `thumbnail: {key, file, contentType, width, height, bytes, sha256}`。儲存目錄為私人 0700、檔名為 `sha256(JSON([bucket, key, sourceSha256]))`，與 transcode worker 同一 id 規則；縮圖鍵為 `stem.thumb.jpg`、檔名固定 `thumbnail.jpg`（0600）。無收據的目錄視為未完成、永不交付；私人或 publishAllowed 為 false 的衍生檔未授權為 403（即使來源公開）、不存在或收據不合規為 404（不洩漏存在性）；已存縮圖位元組與收據不符時以 `thumbnail-delivery-integrity-failed` 拒絕交付、不提供損毀內容。重複儲存回報 `thumbnail-output-exists`，保留既有交付。測試見 `tests/thumbnail-delivery.test.mjs`（已授權交付、未發布及私人拒絕、404、重複、竄改、無效工作、id 穩定性）。

```sh
node --test apps/storage-pipeline/tests/thumbnail-delivery.test.mjs apps/storage-pipeline/tests/read-access.test.mjs apps/storage-pipeline/tests/thumbnail.test.mjs
```

- 驗證樣本（與 Batch 2 樣本位元組一致）：合成 `testsrc2` 640x360 影片 → 縮圖 `clips/a.thumb.jpg`，320x180 JPEG，7,491 bytes，SHA-256 `fe26d0a42dd13d98894216ed2361f2459e1e8b3473cf4a2af848a3c7c0a0c4fb`，交付時雜湊與尺寸再次核對一致。

### 正式 SeaweedFS 接線仍缺（需 MAIN 決定，本批次未動正式儲存）

- S3 主機上的 SeaweedFS S3 gateway 可經 `127.0.0.1:18333` 連到（SeaweedFS 30GB 4.56），但匿名 `ListBuckets` 回 403 AccessDenied；本批次無 S3 憑證可用，gateway 設定 `autoCreateBucket=false`，且 repo 內無 SeaweedFS 客戶端程式。
- 仍缺：(1) storage-pipeline 服務用的 SeaweedFS S3 憑證／IAM 身分（不得寫入 repo 或一般日誌）；(2) 縮圖 bucket 決策與佈建（與來源同 bucket 或專用縮圖 bucket；須由 MAIN／ops 建立）；(3) 由本機 receipt store 上傳 `.thumb.jpg` 至 SeaweedFS 的寫入路徑；(4) 公開媒體端點（`media.pinuyumayan.tw`）的縮圖交付與快取失效接線（`src/cache.mjs` 的 purge 計畫目前只涵蓋來源與 WAV 衍生檔）。在上述決定前，縮圖交付僅限本機 test store，不寫入正式物件。
