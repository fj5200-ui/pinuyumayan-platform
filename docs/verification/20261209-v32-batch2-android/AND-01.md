# AND-01 — Android HostRoute 族語學習組（V3.2 Batch 2）

Date: 2026-12-09 (CST). Branch: `zai/v32-batch2-android`, base `4f5c88d3fa579dd3c0ccf8a22453f3187346f731`.
Clone: `/srv/zai-v32-batch2-android` (verified present, clean, on branch). No MAIN workdir touched.

## Routes (HostRoute 5 → 11)

Added, routeId = V2.9 design id (`docs/design-v29/routes.json`):

| routeId | label | destination |
|---|---|---|
| app-learn | 族語學習 | LearnPendingScreen（見下） |
| app-courses | 課程清單 | LearnPendingScreen |
| app-course | 課程詳細 | LearnPendingScreen（顯示請求的課程 key） |
| app-lesson | 逐句課程 | LearnPendingScreen（顯示課程 key／逐句 key） |
| app-practice | 自主練習 | LearnPendingScreen |
| app-review | 學習複習 | LearnPendingScreen |

`app-dictionary`（詞典）與 `app-word`（詞彙詳細）已由既有 `Dictionary + wordId` 覆蓋，未新增重複路由。
`Learn` 已加入頂部 Tab（Search／Dictionary／Learn／Messages／Settings）。
未新增 deep-link 對應：未驗證課程類 web URL path，`HostLinks.incoming` 維持既有三條路徑。

## Destinations — 實 vs 待建（誠實標示）

- 真實：路由已接線為原生 Compose 目的地 `LearnPendingScreen`，顯示設計路由標題、routeId、
  請求的公開課程／逐句 key，附真實導覽按鈕（前往詞典／返回搜尋）。無假資料、無 WebView。
- 待建：完整課程畫面未接上。`LearnHost`（課程／逐句／練習／複習 Compose 畫面＋引擎）已存在於
  `language-core` 且引擎有單測，但它要求非空課程清單；OpenAPI v1.0.0（49 paths）沒有課程／逐句
  端點，repo 內亦無任何正式課程資料來源（`Course(` 只出現在測試 fixture），故無法餵入真實課程。
  需 MAIN／Z1 決議課程目錄合約後再接線。此為本 slice 的已知缺口，非正式完成。

## Navigation state

- `HostDestination` 新增 `detailId`：Course 為單一公開 key，Lesson 為 `courseKey/lessonKey`，
  嚴格格式驗證（非法 → 還原為 Search）；舊 `wordId` 行為與 `HostPolicyTest` 全部保留。
- 新增純 Kotlin `HostBackStack`（push／pop／save／restore，上限 32，transient 的 UnavailableLink
  不持久化，損毀項目嚴格丟棄）。`MainActivity` 以 `host-back-stack` 持久化，舊 `host-destination`
  單一目的地仍可還原（seed 在 Search 之後，Back 行為不變）；`PlatformHost` Back 改為 stack pop。

## Tests / build（Android host，Gradle 8.13，ANDROID_HOME=/opt/pinuyumayan-emulator/sdk，--offline）

- `:app:testDebugUnitTest` — BUILD SUCCESSFUL（3m 1s）。44 tests，0 failures：
  `HostNavigationTest` 13／13（新），`HostPolicyTest` 7／7，`ManagedNativeSessionsTest` 14／14，
  `NativeIdentityClientTest` 10／10。新測試覆蓋：六路由 round-trip、Lesson 深層路由雙 key、
  最大長度 arg、非法 arg 回退、錯誤路由拒絕、back-stack 順序與 pop、上限 32。
- `:app:assembleDebug` — BUILD SUCCESSFUL（1m 27s）。唯一訊息為既有 strip 提示
 （`libandroidx.graphics.path.so` 照原樣打包），非失敗。
- `language-core` 測試未重跑：未動該模組。Emulator `pinu36`（自 12-08 運行中）未動用、未重啟。

## Notes

- 首次 Gradle 嘗試以 `/opt/pinuyumayan-android-rd-sdk` 失敗（缺 `android-36`）；改用既有
  `build-final.sh` 相同的 `/opt/pinuyumayan-emulator/sdk`（含 android-36／build-tools 36.0.0）後成功。
- 途中 Muse 端 SSH 曾因本機 `known_hosts` 遺失而 `Host key verification failed`；Android 主機金鑰
  已透過 W1 獨立驗證（W1 `~/.ssh/known_hosts` 與 W1 端 keyscan 皆為
  `AAAAC3NzaC1lZDI1NTE5AAAAIBlHCxpOllO7qChS7EIomiE2rh7HIsxNwM2EeZX02Tyf`，
  SHA256 `bJQL4WnkhvEwJ/UBLSX4+pHTHnRJM39fQdJr7c0NzZU`）後才寫入本機 known_hosts。
  W1 金鑰本身亦與 MEMORY 記錄 `StJWaNTvV6J+LoZzc5h8NnfChMAxNrtJgwp5+2gH8Ds` 核對一致。

## Needs MAIN approval / decision

1. 課程目錄合約：課程／逐句端點是否加入 OpenAPI（Z1），或另有課程資料來源；否則 app-course／
   app-lesson／app-practice／app-review 無法呈現真實課程內容。
2. 課程類 deep-link web URL path 確認後，方可新增 `HostLinks.incoming` 對應。
3. 本 slice 不宣稱正式完成；MANAGER／MAIN 驗收另行決定。

## MAIN R80 review disposition

Original Z.ai source evidence above is retained as history, not candidate acceptance. R80 includes only the verified native navigation back-stack and privacy fixes; the six unconnected LearnPendingScreen routes and tab were excluded. Final candidate passed 36/36 JVM tests; see [R80 evidence](../20261209-v3-four-host-r80/summary.json).
