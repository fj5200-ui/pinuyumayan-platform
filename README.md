# MAIN rebuild — V2.9 design intake and foundation candidate
New generation rebuild-20261206-1820. This isolated source candidate does not restore historical product code or claim production deployment. Source maps cover the verified design package, with product API, permissions and validation explicitly NOT VERIFIED. No culture/media objects or secrets are published.
The PDS foundation pure navigation adapter and CSS tokens are first implementation increments; they require actual Web/CMS mounting, PDSMotionClock, native token mapping and end-to-end verification. Do not treat source references, historical evidence, or unit tests as completed product modules.
Test: node --test tests/pds-foundation.test.mjs

## 多主機增量驗證

在同一來源提交的獨立 Git worktree 中使用鎖定的 Node、npm 和依賴。重複驗證時沿用 npm 下載快取，並保留各 worktree 的 `apps/api/tsconfig.tsbuildinfo` 及 `apps/web/.next/cache`。發布封裝依 `deploy/release/README.md` 排除建置快取。

沿用已安裝的依賴時，確認 lockfile、執行環境及安裝範圍符合該命令。整合測試需要 API 的執行依賴，型別檢查另需要 TypeScript 與型別套件。

使用同一提交和 lockfile 並行執行全部 Node 測試分片。下例在 W1 與 Z1 各使用兩個測試 worker，可依主機當下負載調整 `PINU_TEST_CONCURRENCY`。兩片都成功，才視為完整套件通過。

```sh
# W1
PINU_TEST_SHARD=1/2 npm run test:shard
# Z1
PINU_TEST_SHARD=2/2 npm run test:shard
```

`npm test` 仍會執行完整套件。API 型別檢查用 `npm run typecheck --workspace apps/api`，Web 建置用 `npm run build:web`。若需要冷啟驗證，在新的 worktree 執行同一命令即可。

開發中可執行 `npm run verify:changed -- <Git 基準>`。指令納入工作區與分支的變更，並行執行完整 Node 及進度 Python 測試，依來源範圍啟動 API 型別檢查或 Web 建置。共用契約、依賴鎖定檔、資料庫遷移及其他未分類的變更會執行兩項。加上 `--plan` 可查看判定。Android 照常在原生驗證環境執行。合併與發布仍走完整驗證。
