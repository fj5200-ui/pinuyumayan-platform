"""Read MAIN's Git-reviewed progress receipts and verify exact committed evidence."""

import datetime as dt
import hashlib
import json
import re
import subprocess


GENERATION = "rebuild-20261206-1820"
RESET = dt.datetime.fromisoformat("2026-12-06T18:20:00+08:00")
RECEIPT_DIR = "docs/progress/receipts"
RECEIPT_ID = re.compile(r"MAIN-V29-([A-Z][A-Z0-9-]{0,35})-[0-9]{8}-R[0-9]+[A-Z]?")
COMMIT = re.compile(r"[0-9a-f]{40}")
DIGEST = re.compile(r"[0-9a-f]{64}")
EVIDENCE_PATH = re.compile(r"docs/verification/[A-Za-z0-9_-]+/[A-Za-z0-9_][A-Za-z0-9_.-]*")
WORK_ITEM = re.compile(r"(?:eng|plan)-[0-9]{2}-[0-9]{2}|view-[a-z0-9][a-z0-9-]*|PAI-V2-[0-9]{2}")
METRICS = {
    "unit": "單元測試",
    "browser": "瀏覽器測試",
    "httpBoundary": "HTTP 權限邊界",
    "s3Origin": "S3 來源測試",
    "w1Delivery": "Web 媒體交付",
    "nativeJvm": "Android JVM 測試",
    "database": "資料庫測試",
}
TOPICS = {
    "ACCEPTANCE": (27, "正式範圍驗收", "依已核定清冊查核指定規劃、路由或 PAI 工作項目", "其餘範圍依正式驗收證據計分"),
    "SHELL": (2, "共用導覽入口", "搜尋、通知、會員與私訊共用入口驗證", "完整 CMS 共用框架與跨裝置體驗"),
    "SOURCE-AUDIT": (26, "主分支來源稽核", "GitHub 主支來源與 MAIN 工作區核對", "正式容器發布與環境切換"),
    "VALIDATION": (26, "工程驗證與建置", "依版本核對自動測試、建置或隔離驗證紀錄", "正式環境切換與上線驗收"),
    "SEARCH-LANGUAGE": (12, "多語族語及權限搜尋", "四方言、多語詞彙、原文標示、核定別名、撤權及公開搜尋邊界驗證", "完整跨模組索引、CMS 搜尋治理、正式發布及獨立驗收"),
    "SEARCH": (12, "全站搜尋", "最近搜尋、鍵盤操作與跨分頁登入隱私驗證", "完整搜尋治理及正式上線驗收"),
    "ANDROID": (29, "Android 原生 App", "辭典重試、頁次保留及原生操作驗證", "正式公開 API 與應用程式發布驗收"),
    "ANDROID-SEARCH": (29, "Android 全站搜尋", "篩選與已送出查詢、編輯草稿的操作驗證", "正式公開 API 與完整應用程式驗收"),
    "ANDROID-SEARCH-SHARE": (29, "Android 搜尋分享", "從已送出的搜尋條件產生連結並開啟系統分享介面", "完整應用程式驗收與發布"),
    "HERITAGE-BOUNDS": (7, "部落地圖範圍查詢", "驗證公開精確座標的範圍篩選與分頁", "完整互動地圖與正式資料接線"),
    "HOME-WORKFLOW": (20, "首頁配置審核權限", "首頁配置寫入綁定登入工作階段及三角色流程驗證", "完整配置發布回復與正式驗收"),
    "MEDIA-INTEGRITY": (3, "驗證音檔分段完整性", "檢查驗證音檔 SHA-256 後回傳指定區段", "正式音檔授權與大檔串流驗收"),
    "ANDROID-SEARCH-FILTERS": (29, "Android 搜尋篩選", "顯示、個別移除及重設已套用篩選條件", "完整應用程式驗收與發布"),
    "HERITAGE-INDEX": (7, "部落地圖空間索引", "重用 PostGIS 空間索引與原有公開權利投影", "正式互動底圖及已核定圖層"),
    "HOME-RESTORE": (20, "首頁發布歷史與還原", "從歷史版本建立還原草稿，經審核與發布成為新版本", "其餘 CMS 配置功能與正式上線驗收"),
    "MEDIA-PLAYBACK": (3, "波紋播放器載入處理", "支援同一來源重試、載入取消與來源切換", "正式音檔權利與跨端媒體驗收"),
    "NEWS-FEEDS": (10, "最新消息訂閱來源", "RSS 和 Atom 沿用已發布消息投影，並驗證撤下後的即時結果", "正式網址設定與上線訂閱讀回"),
    "EVENT-CALENDAR-FILTERS": (9, "活動行事曆篩選同步", "月曆、週曆與議程共用已送出篩選，並逐一移除條件", "核定正式活動的跨端接線及驗收"),
    "MEDIA-TIMELINE": (3, "音訊播放與緩衝進度", "波紋區分已播放與已緩衝範圍，並提供可讀進度", "正式音檔權利與跨端媒體驗收"),
    "ANDROID-DICTIONARY-FILTERS": (29, "Android 辭典篩選", "更換方言、來源或語音條件時保留已送出查詢與輸入草稿", "正式公開資料、完整應用程式驗收及發布"),
    "FORMAL-SOURCE-PARITY": (27, "正式規劃與設計清冊核對", "核對原始正式規劃、V2.9 設計與公開進度的範圍及雜湊", "逐項取得完成與正式上線驗收證據"),
    "EVENT-CALENDAR-EXPORT": (9, "公開活動行事曆匯出", "依選定期間或單場下載 ICS，單場可開啟 Google 日曆加入頁面", "正式公開活動資料與部署驗收"),
    "EVENT-VILLAGES": (9, "公開活動部落篩選 API", "依發布來源標籤篩選活動清單及日曆，並提供目前公開資料的分頁選項", "Web 篩選操作與正式公開資料接線"),
    "EVENT-VILLAGE-WEB": (9, "活動前台部落篩選", "活動清單、日曆與期間 ICS 共用部落標籤，提供公開部落選項分頁", "正式公開活動資料與完整活動管理驗收"),
    "EVENT-QUICK-DATES": (9, "活動日期快速篩選", "依台灣日期選擇今天、本週、本月或近期 30 天，維持目前部落、分類及搜尋", "正式公開活動資料與完整活動管理驗收"),
    "EVENT-AGENDA-DAYS": (9, "活動議程依台灣日期分組", "依當地日期分組公開活動，跨日延續、午夜結束與活動總數各自正確呈現", "正式公開資料、完整週曆及祭儀規則驗收"),
    "EVENT-WEEK-CULTURAL-BOUNDARY": (9, "週曆選日與祭儀日期邊界", "週曆保留每日活動與篩選，並驗證待核定日期及受限祭儀的公開邊界", "正式祭儀資料及關聯媒體權限驗收"),
    "HERITAGE-CLUSTERS": (7, "部落地圖地點分群", "將目前核定的公開精確地點按視窗分組並回傳筆數", "互動地圖接線與正式圖層資料驗收"),
    "HERITAGE-MAP-DRILLDOWN": (7, "公開地點分群操作", "Web 依公開座標顯示分群，縮小範圍時保留搜尋與分類，可開啟公開地點詳情", "授權底圖、圖層交付與正式資料驗收"),
    "HERITAGE-MARKER-NAMES": (7, "地圖單點名稱與授權", "顯示已核對授權的公開地點名稱與族語名稱，並驗證舊版 API 相容", "授權底圖、圖層及正式地點資料驗收"),
    "MEDIA-SYSTEM-CONTROLS": (3, "音訊系統播放控制", "相容瀏覽器的系統播放與暫停沿用波紋流程，離頁解除", "實體裝置鎖定畫面、耳機及正式媒體驗收"),
    "MEDIA-RETRY-POSITION": (3, "音檔重試續播", "同一音檔重試時從上次實測播放位置續播，切換音檔時從頭播放", "真實網路中斷、授權媒體與跨端驗收"),
    "MEDIA-BUFFERING": (3, "音檔播放中的等待提示", "瀏覽器等待音訊資料時顯示可讀狀態，並保留播放位置和暫停操作", "真實媒體來源的網路條件及跨端驗收"),
    "MEDIA-CATALOG-BOUNDS": (3, "媒體清冊與合成音檔驗證", "限制媒體清冊回應大小及格式，並在隔離 VPS 比對同一合成音檔", "正式來源、公開授權及跨端驗收"),
    "MEDIA-WAV-INTEGRITY": (3, "驗證音檔 PCM 結構及時長", "交付驗證音檔前比對完整雜湊、PCM 幀數與清冊時長，檢查合法附加區塊", "正式來源、授權媒體及跨端驗收"),
    "MEDIA-HTTP-VALIDATORS": (3, "媒體條件與範圍請求", "驗證快取條件優先於範圍請求，並核對既有公開 WAV 的回應標頭及時長", "完整播放與效能品質工作項目驗收"),
    "ANDROID-DICTIONARY-SHARE": (29, "Android 辭典詞條分享", "從已核對公開詞條開啟原生分享並帶入詞條連結", "正式公開詞條與 App 發布驗收"),
    "ANDROID-DICTIONARY-RELATED": (29, "Android 辭典相關詞彙", "按需顯示審閱公開的相關詞彙，支援開啟詞條與返回原頁", "正式公開詞彙資料與 App 發布驗收"),
    "ANDROID-DICTIONARY-CATALOG": (29, "Android 公開語料來源", "查看公開資料來源統計並依方言與來源篩選，保留已提交的搜尋", "正式公開語料、裝置與 App 發布驗收"),
    "ANDROID-DICTIONARY-HISTORY": (29, "Android 辭典最近搜尋", "驗證裝置端預設停用、成功手動查詢留存，以及草稿與畫面重建的保存邊界", "重查與刪除的裝置操作、正式語料及 App 發布驗收"),
    "ANDROID-DICTIONARY-HISTORY-UI": (29, "Android 辭典歷史操作介面", "用裝置量測確認可捲動列表中的重查與刪除按鈕已恢復可操作範圍", "重查與刪除的實際點擊、正式 App 宿主及發布驗收"),
    "ANDROID-HISTORY-ACTIONS": (29, "Android 辭典歷史操作驗證", "在隔離 Android API 36 確認音訊篩選送出正確參數，定位最近搜尋畫面尚未通過的步驟", "歷史畫面、重查、刪除、清除、停用及裝置端保存驗收"),
    "BETA-WEB-RECOVERY": (26, "Beta Web 映像復原候選", "以歷史已校驗的執行檔重封裝，隔離查驗首頁、工作區登入邊界與靜態資源", "Web 與 API 及資料接線驗證、Beta 入口恢復"),
    "BETA-STATUS-BRIDGE": (26, "新版 Web 與 API 狀態接線", "隔離驗證新版服務配對、狀態讀取及 API 暫停後的回復", "發布映像封裝、授權正式資料與 Beta 入口驗收"),
    "BETA-WEB-ROUTING-CANDIDATE": (26, "新版 Beta Web 映像與入口候選", "封裝釘定 MAIN 來源的 Web 映像，隔離驗證既有 Beta 上游名稱及移除復原", "新版 API、相容 Beta 資料及公開入口切換"),
    "BETA-API-PACKAGE": (26, "新版 Beta API 映像與資料相容查核", "封裝新版 API 映像，驗證 PostgreSQL 重開後原程序恢復，以及舊資料庫差異", "可保留公開權利的資料移轉、掛載與公開入口驗收"),
    "BETA-HERITAGE-PREFLIGHT": (7, "Beta 文化與地理移轉預檢", "核對供應的備份與逐筆核定對照，並在隔離 PostGIS 驗證受限資料與私人座標的公開邊界", "核對實際保管的核定證據、選定資料版本並演練移轉"),
    "BETA-HERITAGE-PAYLOAD": (7, "Beta 地理公開內容指紋", "比對審閱指紋與擬匯入的公開欄位，座標或區域改動須重新核對", "比對正式備份保管證據，完成選定資料的移轉演練"),
    "BETA-WEB-API-PAIR": (26, "Beta 跨端登入與資料庫復原演練", "隔離驗證既有 Web 候選、修正版 API 及同工作階段的資料庫中斷復原", "同版發布映像、正式資料與身分對照、公開入口切換"),
    "BETA-EXACT-IMAGE-PAIR": (26, "同版 Beta Web 與 API 映像", "以相同 MAIN 版本驗證封裝的 Web 與 API 映像及隔離接線", "正式資料與身分對照、公開入口及上線驗收"),
    "MEMBER-WORKSPACE-VERIFICATION": (15, "會員中心與隱私流程", "實際驗證登入、本人資料修改、訪客預覽及本人其他工作階段撤銷", "正式會員資料與公開個人頁面驗收"),
    "MEMBER-FOUNDATION-ACCEPTANCE": (15, "會員中心與工作階段隔離基礎", "驗證本人資料、跨帳號隔離、工作階段撤銷及公開欄位撤回", "正式會員、公開檔案與完整隱私功能各自驗收"),
}


def git(repo, *args):
    return subprocess.check_output(["git", "-C", str(repo), *args], timeout=20)


def load_unique_json(raw):
    def unique_object(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise ValueError(f"duplicate JSON key: {key!r}")
            result[key] = value
        return result

    return json.loads(raw, object_pairs_hook=unique_object)


def parse_timestamp(value):
    if not isinstance(value, str):
        raise ValueError("receipt timestamp must be a string")
    timestamp = dt.datetime.fromisoformat(value.replace("Z", "+00:00"))
    if timestamp.tzinfo is None:
        raise ValueError("receipt timestamp must include timezone")
    return timestamp


def require_ancestor(repo, parent, child):
    if not isinstance(parent, str) or not COMMIT.fullmatch(parent):
        raise ValueError("invalid receipt commit")
    status = subprocess.run(
        ["git", "-C", str(repo), "merge-base", "--is-ancestor", parent, child],
        capture_output=True, timeout=20,
    )
    if status.returncode:
        raise ValueError("receipt commit is not in the verified source lineage")


def receipt_metrics(counts):
    if not isinstance(counts, dict) or set(counts) - {
        key + suffix for key in METRICS for suffix in ("Passed", "Total")
    }:
        raise ValueError("invalid receipt metric names")
    metrics = []
    for key, label in METRICS.items():
        if key + "Passed" not in counts and key + "Total" not in counts:
            continue
        passed, total = counts.get(key + "Passed"), counts.get(key + "Total")
        if type(passed) is not int or type(total) is not int or not 0 <= passed <= total <= 100000 or total == 0:
            raise ValueError("invalid receipt metric counts")
        metrics.append({"label": label, "passed": passed, "total": total})
    return metrics


def read_git_receipts(repo, head, now):
    entries = git(repo, "ls-tree", "-r", "-z", head, "--", RECEIPT_DIR).decode().split("\0")
    if len(entries) > 1001:
        raise ValueError("too many Git receipts")
    receipts = {}
    for entry in filter(None, entries):
        spec, path = entry.split("\t", 1)
        receipt_id = path.removeprefix(RECEIPT_DIR + "/").removesuffix(".json")
        match = RECEIPT_ID.fullmatch(receipt_id)
        if not spec.startswith("100644 blob ") or not path.endswith(".json") or not match or match[1] not in TOPICS:
            raise ValueError(f"invalid tracked receipt file: {path!r}")
        raw = git(repo, "show", head + ":" + path)
        if len(raw) > 250000:
            raise ValueError(f"receipt is too large: {receipt_id}")
        try:
            body = load_unique_json(raw)
            receipts[receipt_id] = validate_receipt(repo, head, now, receipt_id, match[1], body)
        except (TypeError, ValueError, KeyError, subprocess.SubprocessError) as error:
            raise ValueError(f"invalid tracked receipt {receipt_id}: {error}") from error
    return receipts


def validate_receipt(repo, head, now, receipt_id, topic, body):
    expected_fields = {"schema", "generation", "receiptId", "verifiedAt", "sourceCommit", "evidenceCommit",
                       "completedWorkItems", "evidenceFiles"}
    if not isinstance(body, dict) or set(body) not in (expected_fields, expected_fields | {"testCounts"}):
        raise ValueError("invalid receipt fields")
    if type(body["schema"]) is not int or body["schema"] != 1 or body["generation"] != GENERATION or body["receiptId"] != receipt_id:
        raise ValueError("invalid receipt identity")
    if not RESET <= parse_timestamp(body["verifiedAt"]) <= now:
        raise ValueError("receipt is outside the current generation")
    source, evidence_commit = body["sourceCommit"], body["evidenceCommit"]
    require_ancestor(repo, evidence_commit, head)
    require_ancestor(repo, source, evidence_commit)
    work_items = body["completedWorkItems"]
    if (not isinstance(work_items, list) or len(work_items) > 100
        or any(not isinstance(item, str) or not WORK_ITEM.fullmatch(item) for item in work_items)
        or len(set(work_items)) != len(work_items)):
        raise ValueError("invalid completed work items")
    evidence = body["evidenceFiles"]
    if not isinstance(evidence, dict) or not 1 <= len(evidence) <= 100:
        raise ValueError("committed evidence is required")
    for path, digest in evidence.items():
        if not EVIDENCE_PATH.fullmatch(path) or not isinstance(digest, str) or not DIGEST.fullmatch(digest):
            raise ValueError("invalid evidence path or digest")
        if hashlib.sha256(git(repo, "show", evidence_commit + ":" + path)).hexdigest() != digest:
            raise ValueError(f"evidence digest mismatch: {path}")
    module_id, title, work, remaining = TOPICS[topic]
    return {
        "completed_work_items": set(work_items),
        "activity": {
            "receiptId": receipt_id, "moduleId": module_id, "title": title, "work": work, "remaining": remaining,
            "verifiedAt": body["verifiedAt"], "sourceCommit": source[:12],
            "evidenceVerified": len(evidence), "evidenceTotal": len(evidence),
            "metrics": receipt_metrics(body.get("testCounts", {})), "status": "partial_validation",
        },
    }
