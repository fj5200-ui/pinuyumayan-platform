// 播放佇列核心（eng-03-03）：佇列、循環、逐句、續播、錯誤重試與預載順序。純邏輯，無 DOM。
export type QueueMode = "sequential" | "loop-all" | "loop-one";
export type QueueItem = {id: string; durationMs: number};
export type Segment = {id: string; startMs: number; endMs: number};
export type QueueState = {
 items: QueueItem[];
 index: number;
 mode: QueueMode;
 segments: Record<string, Segment[]>;
 failures: Record<string, number>;
 positions: Record<string, number>;
};
export const MAX_QUEUE = 64;
export const MAX_FAILURES = 3;
const validIndex = (s: QueueState, index: number): boolean =>
 Number.isSafeInteger(index) && index >= 0 && index < s.items.length;
export function emptyQueue(mode: QueueMode = "sequential"): QueueState {
 return {items: [], index: -1, mode, segments: {}, failures: {}, positions: {}};
}
export function enqueue(s: QueueState, items: QueueItem[]): QueueState {
 const seen = new Set<string>();
 const unique: QueueItem[] = [];
 for (const item of [...s.items, ...items]) {
  if (unique.length >= MAX_QUEUE) break;
  if (typeof item.id !== "string" || !item.id || !Number.isSafeInteger(item.durationMs) || item.durationMs <= 0 || seen.has(item.id)) continue;
  seen.add(item.id); unique.push(item);
 }
 return {...s, items: unique, index: s.index < 0 && unique.length > 0 ? 0 : Math.min(s.index, unique.length - 1)};
}
export function remove(s: QueueState, id: string): QueueState {
 const at = s.items.findIndex(i => i.id === id);
 if (at < 0) return s;
 const items = s.items.filter(i => i.id !== id);
 const index = items.length === 0 ? -1 : at < s.index ? s.index - 1 : Math.min(s.index, items.length - 1);
 const positions = {...s.positions}, failures = {...s.failures}, segments = {...s.segments};
 delete positions[id]; delete failures[id]; delete segments[id];
 return {...s, items, index, positions, failures, segments};
}
export function jump(s: QueueState, index: number): QueueState {
 if (!validIndex(s, index)) return s;
 return {...s, index};
}
export function next(s: QueueState): QueueState {
 if (s.items.length === 0 || s.index < 0) return s;
 if (s.mode === "loop-one") return s;
 const candidate = s.index + 1;
 if (candidate < s.items.length) return {...s, index: candidate};
 if (s.mode === "loop-all") return {...s, index: 0};
 return s;
}
export function previous(s: QueueState, restartThresholdMs = 3000): QueueState {
 if (s.items.length === 0 || s.index < 0) return s;
 const current = s.items[s.index];
 const position = Object.hasOwn(s.positions,current.id) ? s.positions[current.id] : 0;
 if (position > restartThresholdMs) return {...s, positions: {...s.positions, [current.id]: 0}};
 const candidate = s.index - 1;
 if (candidate >= 0) return {...s, index: candidate};
 if (s.mode === "loop-all") return {...s, index: s.items.length - 1};
 return {...s, positions: {...s.positions, [current.id]: 0}};
}
export function setMode(s: QueueState, mode: QueueMode): QueueState {
 return {...s, mode};
}
export function recordFailure(s: QueueState, id: string): QueueState {
 if (!s.items.some(i => i.id === id)) return s;
 const failures = {...s.failures, [id]: (Object.hasOwn(s.failures,id) ? s.failures[id] : 0) + 1};
 return {...s, failures};
}
export function clearFailure(s: QueueState, id: string): QueueState {
 if (!Object.hasOwn(s.failures,id)) return s;
 const failures = {...s.failures};
 delete failures[id];
 return {...s, failures};
}
export function failedBeyondRetry(s: QueueState, id: string): boolean {
 return (Object.hasOwn(s.failures,id) ? s.failures[id] : 0) >= MAX_FAILURES;
}
export function savePosition(s: QueueState, id: string, positionMs: number): QueueState {
 if (!s.items.some(i => i.id === id) || !Number.isFinite(positionMs) || positionMs < 0) return s;
 const item = s.items.find(i => i.id === id)!;
 const clamped = Math.min(positionMs, item.durationMs);
 return {...s, positions: {...s.positions, [id]: clamped}};
}
export function resumeOffset(s: QueueState, id: string, minMs = 1000): number | null {
 const position = Object.hasOwn(s.positions,id) ? s.positions[id] : undefined;
 const item = s.items.find(i => i.id === id);
 if (position === undefined || !item) return null;
 return position >= minMs && position < item.durationMs ? position : null;
}
export function setSegments(s: QueueState, id: string, segments: Segment[]): QueueState {
 const item=s.items.find(i=>i.id===id);
 if (!item) return s;
 const sorted = [...segments].sort((a, b) => a.startMs - b.startMs);
 if (!sorted.every(seg => Number.isSafeInteger(seg.startMs) && Number.isSafeInteger(seg.endMs) && seg.startMs >= 0 && seg.endMs > seg.startMs && seg.endMs <= item.durationMs && typeof seg.id === "string" && seg.id.length > 0)) return s;
 if(new Set(sorted.map(seg=>seg.id)).size!==sorted.length)return s;
 for (let i = 1; i < sorted.length; i++) if (sorted[i].startMs < sorted[i - 1].endMs) return s;
 return {...s, segments: {...s.segments, [id]: sorted}};
}
export function segmentAt(s: QueueState, id: string, positionMs: number): Segment | null {
 const segments = Object.hasOwn(s.segments,id) ? s.segments[id] : undefined;
 if (!segments) return null;
 for (const seg of segments) if (positionMs >= seg.startMs && positionMs < seg.endMs) return seg;
 return null;
}
export function nextSegment(s: QueueState, id: string, positionMs: number): Segment | null {
 const segments = Object.hasOwn(s.segments,id) ? s.segments[id] : undefined;
 if (!segments) return null;
 return segments.find(seg => seg.startMs > positionMs) ?? null;
}
export function preloadOrder(s: QueueState, count = 2): string[] {
 if (!validIndex(s,s.index) || !Number.isSafeInteger(count) || count <= 0) return [];
 if(s.mode === "loop-one") return [s.items[s.index].id];
 const order: string[] = [];
 const n = s.items.length;
 for(let step=1;step<=Math.min(count,n-1);step++){
  const candidate=s.mode==="loop-all"?(s.index+step)%n:s.index+step;
  if(candidate>=n)break;
  order.push(s.items[candidate].id);
 }
 return order;
}
