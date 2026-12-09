# W1 同版 Web／API 可重現封裝與 CMS 編譯產物修正

受測來源 `926b948d05625a2d784ef32c81da0e5b6a44bb98`，正式程式基線為 R73 `65f59dba12c78168985031efd3b64915c116a005`。本輪在既有產品新增版本化封裝工具，並修正 CMS 依賴原始碼目錄的執行方式。

## 產品與工程修改

- `cms-nav.ts` 由建置時匯入 V2.9 routes.json，runtime 不再向上搜尋 docs。production 導覽依 `.next/server/app-paths-manifest.json` 精確判定已編譯頁面，缺漏或不合法值拒絕；原83條規劃路由與工作區歸類保留。
- `scripts/package-release.py` 從完整Git commit匯出明確來源，使用同一lockfile的乾淨建置依賴及分角色production依賴。禁止覆寫既有產物目錄、來源symlink、環境／金鑰／npm憑證形狀檔與開發依賴混入runtime。
- 沿用既有 Dockerfile 與已釘定 base image。Web／API同來源標籤、基礎layers、非root、埠契約與實際應用檔案逐項核對；依賴為npm ci lock integrity與版本核對，未宣稱image node_modules逐byte比對。
- Web smoke在network none、唯讀、無公開埠、無source bind mount下實測；API smoke載入fastify、pg、otpauth、@simplewebauthn/server。兩份映像均匯出固定archive並以SHA-256驗證送達Z1，待該線完成資料庫配對證據。

## 實際驗證

- 封裝 job `qpf6peqmu4` exit 0，2026-12-09 11:53:55–11:56:14（Asia/Taipei）。
- 封裝邊界 **11／11**；CMS原有及編譯manifest測試 **9／9**。
- Web production build、乾淨offline npm安裝、角色runtime依賴、兩個映像建置與smoke通過。
- Web映像460份應用檔案、API120份與staging逐檔SHA相同；production lock套件Web23、API86。
- Web健康／首頁／狀態頁／登入／靜態SVG200；未登入API401；無上游BFF503；訊息與兩CMS頁實際回傳200串流login redirect，檢查同源login、正確next、no-store及未輸出私人工作區。
- Web image `sha256:d42570836b9be145a7c835d1cf477c1603566b62713ed00f1fa59b4be06b1345`。
- API image `sha256:8df9a2de59ab3092d683fbc80038361a00ec0c119fad91e39fdaee59b760eb2e`。
- W1→Z1傳輸job `822snn43ra` exit0，兩archive大小及SHA相同，驗證收據見transfer-receipt.json。

## 保留的失敗與校正

首次新封裝器白名單漏掉共用PDS建置輸入；補入後發現CMS原有runtime檔案路徑依賴。修正CMS為建置匯入及編譯manifest後Web建置成功。接著沿用R46的舊smoke只接受HTTP redirect，對目前合法Next串流redirect誤判失敗；保留原stderr與實際meta/NEXT_REDIRECT診斷，再驗證正確login導向。沒有為了通過而更改登入保護或接受任意200。

11:49公開Beta匿名curl觀測為health200、兩CMS頁307；未重現公開匿名500，也沒有宣稱已驗既有已登入CMS。所有失敗紀錄都保留，個別來源版本與成功版本分開。

## 現場資源處置

總管Issue #2／#12指出的長時間高CPU程序，已核對為2026-12-07 MAIN R13初始Playwright fixture，network none、無公開埠、掛載均屬該輪驗證目錄。R13最終收據已提交。本輪僅暫停該遺留容器，保留程序、檔案、日誌及恢復方式；原證據SHA未變，沒有把暫停計作測試成功。既有Beta／正式Web健康狀態維持。

## 交付界線

本目錄證明實作、同版映像封裝及上述runtime smoke。API實際資料庫／身份／權利接線另由Z1保存配對結果；沒有正式資料映射、正式登入、公開Beta切換或完整CMS驗收聲明。沿用base不等同本輪完成新漏洞掃描。Private資料與憑證未寫入Git，原始log及大型映像archive留在W1固定stage。`completedWorkItems`不增加。
