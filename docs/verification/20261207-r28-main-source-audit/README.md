# R28 GitHub 主支正式來源稽核與提交

既有工作包 `eng-26-03` 的正式來源為 `fj5200-ui/pinuyumayan-platform`。2026-12-07 22:08（台灣時間）查證 GitHub `main`、W1 MAIN 的乾淨工作樹及官方來源的新複本，三者均指向 R27 `0a372b173d23408e834a972389d47c20a4716788`。W1 結果與新複本的 tree 均是 `2de62b84c7278b07936fd5cb004b4aa1f8657cb1`，W1 的抓取及推送設定也符合正式來源。[GitHub 提交](https://github.com/fj5200-ui/pinuyumayan-platform/commit/0a372b173d23408e834a972389d47c20a4716788) · [W1 讀回紀錄](w1-main-readback.json)

在完整複本上檢查 R24、R25 及 R26 提交均為正式主支祖先，並通過 Git 物件嚴格檢查。當前主支共有 135 筆提交、799 個檔案，1083 個不同的可達內容物件均經五類憑證格式檢查，命中 0。主支當前的受檢憑證路徑樣式命中 0。另固定建置鎖檔、OpenAPI、設計基線及工作清冊等八個檔案的 SHA‑256。憑證檢查限定所列格式，完整資安測試與部署驗收依各自工作包辦理。 [完整來源稽核資料](official-source.json)

`scripts/audit-main-source.py` 只讀取 Git 設定、本機物件與遠端分支參照，同時驗證預設分支。以較舊的 R26 完整提交或 R27 簡寫作為預期來源均遭拒絕。稽核完成時再次讀取正式主支，以確保期間釘選的提交一致。MAIN 主支治理以既有議題為準。 [專案主支規則](https://github.com/fj5200-ui/pinuyumayan-platform/issues/1)

完整 Git 複本中可重跑，`--source` 使用當時 GitHub `main` 的完整提交 ID。

```bash
GIT_TERMINAL_PROMPT=0 python3 scripts/audit-main-source.py \
  --source "$(git ls-remote origin refs/heads/main | cut -f1)" \
  --ancestor 4ab233d80080d39d2672e7fd405710c47bc5243a \
  --ancestor 651a11428a5693ca1d63fb6683c436bb421e \
  --ancestor d12c8ef41529b5b5537dd890b95e7af7bf1dcf92
```
