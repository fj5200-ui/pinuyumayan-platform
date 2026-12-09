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

正常例外失敗會清除本次獨占建立的未完成作業目錄。程序被強制終止或主機關機時，可能留下沒有收據的私人目錄；此類目錄不能交付，也不由重試作業自動刪除。應先核對現場程序及來源，再由營運清理或改用新的私人輸出根目錄。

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

此交付補足單檔轉檔執行能力；`eng-30-04` 的實際上傳事件、持久工作佇列、隔離物件移動與撤權快取失效仍須由後續整合另行驗收。
