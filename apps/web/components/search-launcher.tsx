"use client";

import {useEffect, useRef, useState, useSyncExternalStore} from "react";
import {usePathname, useRouter} from "next/navigation";
import {
  hitHref, isSearchResult, parseSearchQuery, searchQueryString, SEARCH_TYPES, type SearchHit
} from "../../../packages/platform-contract/search.ts";
import {
  clearRecentSearches, parseSearchHistory, readSearchHistorySnapshot, recordRecentSearch,
  removeRecentSearch, setSearchHistoryEnabled, subscribeSearchHistory
} from "../lib/search-history";

type SuggestionState = "idle" | "loading" | "ready" | "error" | "invalid";
const serverHistorySnapshot = () => null;

export function SearchLauncher() {
  const dialog = useRef<HTMLDialogElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const revision = useRef(0);
  const composition = useRef(false);
  const [opened, setOpened] = useState(false);
  const [value, setValue] = useState("");
  const [composing, setComposing] = useState(false);
  const [items, setItems] = useState<SearchHit[]>([]);
  const [active, setActive] = useState(-1);
  const [state, setState] = useState<SuggestionState>("idle");
  const [historyError, setHistoryError] = useState(false);
  const history = parseSearchHistory(useSyncExternalStore(
    subscribeSearchHistory, readSearchHistorySnapshot, serverHistorySnapshot
  ));
  const router = useRouter();
  const pathname = usePathname();

  function open() {
    if (!dialog.current || dialog.current.open) return;
    dialog.current.showModal();
    setOpened(true);
    input.current?.focus();
  }

  function close() {
    dialog.current?.close();
  }

  function changeValue(next: string) {
    revision.current++;
    setItems([]);
    setActive(-1);
    setValue(next);
  }

  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey ||
          event.key.toLowerCase() !== "k" || event.isComposing) return;
      event.preventDefault();
      open();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);

  useEffect(() => {
    dialog.current?.close();
  }, [pathname]);

  useEffect(() => {
    const current = ++revision.current;
    const controller = new AbortController();
    setActive(-1);
    setItems([]);
    if (!opened || composing || !value.trim()) {
      setState("idle");
      return () => controller.abort();
    }

    const query = parseSearchQuery({q: value, limit: "6"});
    if (!query) {
      setState("invalid");
      return () => controller.abort();
    }

    setState("loading");
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch("/api/search?" + searchQueryString(query), {
          cache: "no-store", signal: controller.signal
        });
        const result: unknown = await response.json();
        if (!response.ok || !isSearchResult(result)) throw Error();
        if (current === revision.current && !controller.signal.aborted) {
          setItems(result.items);
          setState("ready");
        }
      } catch {
        if (current === revision.current && !controller.signal.aborted) setState("error");
      }
    }, 280);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [value, opened, composing]);

  function go(href: string) {
    changeValue("");
    close();
    router.push(href);
  }

  function submit(term: string) {
    if (composition.current) return;
    const query = parseSearchQuery({q: term});
    if (!query) {
      setState("invalid");
      return;
    }
    recordRecentSearch(query.q);
    go("/search?" + searchQueryString(query));
  }

  const suggestionStatus = {
    idle: "",
    loading: "正在查詢…",
    ready: items.length ? "" : "沒有符合條件的已發布結果。",
    error: "暫時無法取得搜尋建議，可進入結果頁重試。",
    invalid: "請確認搜尋條件與引號。"
  }[state];

  return <>
    <button ref={button} type="button" className="icon-action search-trigger"
      aria-label="開啟全站搜尋" aria-haspopup="dialog" aria-keyshortcuts="Control+K Meta+K" onClick={open}>
      <span aria-hidden="true" className="search-icon"/>
    </button>
    <dialog ref={dialog} className="search-dialog" aria-labelledby="search-dialog-title"
      onClose={() => {
        setOpened(false);
        composition.current = false;
        setComposing(false);
        button.current?.focus();
      }}
      onClick={event => { if (event.target === event.currentTarget) close(); }}>
      <div className="search-dialog-inner">
        <div className="search-dialog-head">
          <h2 id="search-dialog-title">全站搜尋</h2>
          <button type="button" className="icon-action" aria-label="關閉搜尋" onClick={close}>
            <img src="/pds/close.svg" alt="" width="24" height="24"/>
          </button>
        </div>
        <form role="search" onSubmit={event => {
          event.preventDefault();
          if (composition.current) return;
          const selected = items[active];
          if (selected) go(hitHref(selected));
          else submit(value);
        }}>
          <div className="search-dialog-input">
            <input ref={input} type="search" maxLength={100} aria-label="搜尋文化、部落、族語、活動、消息及使用說明"
              placeholder="輸入關鍵字" role="combobox" aria-autocomplete="list"
              aria-controls="search-suggestions" aria-expanded={items.length > 0}
              aria-activedescendant={items[active] ? "search-suggestion-" + active : undefined}
              value={value} onChange={event => changeValue(event.target.value)}
              onCompositionStart={() => {
                composition.current = true;
                revision.current++;
                setItems([]);
                setActive(-1);
                setComposing(true);
              }}
              onCompositionEnd={event => {
                composition.current = false;
                changeValue(event.currentTarget.value);
                setComposing(false);
              }}
              onKeyDown={event => {
                if (event.nativeEvent.isComposing || composition.current) return;
                if (event.key === "Escape") {
                  event.preventDefault();
                  close();
                  return;
                }
                if (!items.length) return;
                if (event.key === "ArrowDown") {
                  event.preventDefault();
                  setActive(index => (index + 1) % items.length);
                } else if (event.key === "ArrowUp") {
                  event.preventDefault();
                  setActive(index => index <= 0 ? items.length - 1 : index - 1);
                }
              }}/>
            <button className="auth-primary" type="submit">搜尋</button>
          </div>
        </form>
        <div role="status" className="search-overlay-state">{suggestionStatus}</div>
        <div role="listbox" id="search-suggestions" aria-label="公開搜尋建議">
          {items.map((item, index) => <div role="option" aria-selected={active === index}
            id={"search-suggestion-" + index} key={item.kind + ":" + item.id}
            className="search-suggestion" onPointerDown={event => event.preventDefault()}
            onClick={() => go(hitHref(item))}>
            <strong>{item.title}</strong><small>{SEARCH_TYPES[item.kind]}</small>
          </div>)}
        </div>
        {!value.trim() && <>
          <section className="search-history" aria-labelledby="search-history-title">
            <div className="search-history-header">
              <h3 id="search-history-title">最近搜尋</h3>
              {!!history?.length && <button type="button" className="auth-secondary"
                onClick={() => {
                  const cleared = clearRecentSearches();
                  setHistoryError(!cleared);
                  if (cleared) input.current?.focus();
                }}>清除最近搜尋</button>}
            </div>
            <label className="search-history-opt-in">
              <input type="checkbox" checked={history !== null}
                onChange={event => setHistoryError(!setSearchHistoryEnabled(event.currentTarget.checked))}/>
              保留本分頁的搜尋紀錄
            </label>
            {historyError && <p role="status" className="search-overlay-state">目前無法變更搜尋紀錄。</p>}
            {history && (history.length ? <ul className="search-history-list">
              {history.map(term => <li key={term}>
                <button className="auth-secondary" type="button" onClick={() => submit(term)}>{term}</button>
                <button className="icon-action" type="button" aria-label={"從最近搜尋移除 " + term}
                  onClick={() => {
                    const removed = removeRecentSearch(term);
                    setHistoryError(!removed);
                    if (removed) input.current?.focus();
                  }}>
                  <img src="/pds/close.svg" alt="" width="20" height="20"/>
                </button>
              </li>)}
            </ul> : <p className="search-overlay-state">尚無搜尋紀錄。</p>)}
          </section>
          <nav className="search-quick" aria-label="快速前往">
            <button type="button" className="auth-secondary" onClick={() => go("/support/status")}>服務狀態</button>
            <button type="button" className="auth-secondary" onClick={() => go("/preferences/appearance")}>外觀與閱讀</button>
          </nav>
        </>}
        <p className="search-help">↑ ↓ 選擇建議　Enter 開啟　Esc 關閉</p>
      </div>
    </dialog>
  </>;
}
