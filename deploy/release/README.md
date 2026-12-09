# R16 isolated release candidates
Fresh cached official Node source ID sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f. On W1 the cached equivalent tag is pinu-main-zlib-base-web:20261207; Z1 node:24-bookworm-slim. Check actual IDs before building. Rebuild signed Debian security packages, verify PAM and zlib target versions. The R15 API patch image inherited /app from the retired runtime and must not be used as a clean product base. Product images use only new source and the pinned npm lockfile. Prepare staging from git archive plus production dependencies; copy only explicit package manifests, code, compiled Web output/public assets, shared contract (API), no secrets, DB dumps, research payloads, .git, validation fixtures or build cache. Node nonroot, require existing external mounted secret files, no baked env or credentials. These are immutable local release candidates, not replacement of existing services or proof of full vulnerability clearance. Run new artifact smoke tests and inventory; actual deployment only under supported access, original quality conditions and separate rollback verification.
R16 TLS root cause: cached official slim base lacks system CA bundle; install Debian-signed ca-certificates. Verify actual CA file and keep TLS verification enabled.

R16 image scan remediation: patch libzstd1 CVE-2026-124851 with Debian 1.5.4+dfsg2-5+deb12u1; keep npm only in build image, remove npm/npx from final runtime filesystem (unused, vulnerable bundled tar). Debian CVE-2023-45853 bookworm source tracker notes contrib/minizip not built; retain raw finding, verify actual binary inventory before applicability disposition. No scanner exceptions or ignore flags.

R17 candidate hardening: strip privilege bits from regular files under /usr in the isolated final image, preserve package contents; root-owned application files with no group/other write. Runtime must still use nonroot, read-only filesystem, cap-drop ALL and no-new-privileges. This reduces local escalation surface, not a substitute for distro CVE fixes.

## 同版本可重現封裝（2026-12-09）

`scripts/package-release.py` 把既有 R46 隔離封裝流程移入版本控制，Web runtime smoke 沿用已驗證的 R46 行為。從一個完整 Git commit 匯出明確允許的來源，再依同一份 lockfile 安裝建置與各角色 production 依賴。產物使用現有 `Dockerfile.web`／`Dockerfile.api`，沒有新增第二套服務。

執行時指定：`--source` 完整 40 字元 commit、`--output` 尚不存在且在程式工作區外的絕對目錄、`--base-image` 既有乾淨 base tag、`--base-id` 已核對的完整 image ID。`--offline` 使用既有 npm cache；`--archive` 另存各映像的 gzip archive 與 SHA-256。可用 `--npm-cache` 指定既有 cache 路徑。

腳本拒絕帶環境／金鑰／備份檔的 Git 輸入、來源 symlink、開發依賴混入 runtime、依賴版本與 lock 不符及覆寫既有輸出；建置環境不繼承應用程式秘密。兩個 runtime 的實際檔案逐項與封裝輸入比對，並檢查來源標籤、基礎映像 layers、非 root 使用者及對外埠契約。

Web smoke 在無網路、唯讀檔案系統、無公開埠、無 source bind mount 的容器執行，驗證健康、公開頁、登入需求、私訊未登入邊界、靜態資產與上游不可用回應。API smoke 會載入包含 Passkey 的四個實際 runtime 依賴；它不等於資料庫與 API 接線完成，資料庫整合仍為獨立必要驗證。

唯一輸出目錄保留原始 build/npm logs、來源與映像檔案清單、production 依賴清單、smoke 結果及成功 `manifest.json`。失敗只產生失敗紀錄，不宣稱成功；腳本清理的範圍僅為自己建立且有相符標籤的短期 smoke 容器，保留來源與產物供查證。它不切換服務、不執行 migration、不讀取 runtime 憑證；沿用 pinned base 不代表已重新完成當日漏洞掃描。
