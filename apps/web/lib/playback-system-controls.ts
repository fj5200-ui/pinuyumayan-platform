type AudioSession = Pick<MediaSession, "setActionHandler" | "playbackState">;
type PlaybackAction = Extract<MediaSessionAction, "play" | "pause">;

export function setAudioSessionState(session: AudioSession | undefined, state: MediaSessionPlaybackState): void {
 if (!session) return;
 try { session.playbackState=state; }
 catch { /* The browser can refuse system media controls without interrupting playback. */ }
}

export function bindAudioSession(session: AudioSession | undefined, handlers: Record<PlaybackAction, () => void>): () => void {
 if (!session) return () => {};
 const registered: PlaybackAction[]=[];
 for (const action of ["play", "pause"] as const) {
  try {
   session.setActionHandler(action, handlers[action]);
   registered.push(action);
  } catch { /* Individual actions may be unsupported by the browser. */ }
 }
 return () => {
  for (const action of registered) {
   try { session.setActionHandler(action, null); }
   catch { /* The browser may have already released its media session. */ }
  }
  setAudioSessionState(session, "none");
 };
}
