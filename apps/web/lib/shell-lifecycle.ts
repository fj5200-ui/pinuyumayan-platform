export interface NavigatorLike { readonly onLine?: boolean }
export type MediaElementLike = { readonly paused: boolean; readonly ended: boolean; pause(): void };
export type MediaCollection = { forEach(callback: (element: MediaElementLike) => void): void };
export type MediaRootLike = { querySelectorAll(selectors: "audio,video"): MediaCollection };
export type HistoryLike = { readonly length: number };

/** 連線狀態只信賴瀏覽器提供的 navigator.onLine；無法取得時視為連線，不虛報離線。 */
export function isOnline(navigatorLike: NavigatorLike | undefined): boolean {
 return !navigatorLike || navigatorLike.onLine !== false;
}

export function offlineMessage(online: boolean): string {
 return online ? "" : "目前離線，內容可能不是最新版。";
}

export function recoveredMessage(): string {
 return "連線已恢復。";
}

/** 收集目前播放中的音訊與影片；只取 !paused 且 !ended 的元素，暫停或已結束的不重複處理。 */
export function playingMedia(root: MediaRootLike): MediaElementLike[] {
 const found: MediaElementLike[] = [];
 root.querySelectorAll("audio,video").forEach((element) => {
  if (!element.paused && !element.ended) found.push(element);
 });
 return found;
}

/** 逐一暫停播放中的媒體；單一元素拒絕暫停時繼續處理其餘元素，回傳成功暫停數。 */
export function pauseMediaElements(elements: readonly MediaElementLike[]): number {
 let paused = 0;
 for (const element of elements) {
  if (element.paused) continue;
  try { element.pause(); paused++; }
  catch { /* 個別元素可能處於無法暫停的狀態；不得中斷其餘元素的清理。 */ }
 }
 return paused;
}

/** 只有瀏覽器歷史真的存在上一頁（length>1）才提供返回控制，避免假按鈕。 */
export function canGoBack(history: HistoryLike): boolean {
 return history.length > 1;
}
