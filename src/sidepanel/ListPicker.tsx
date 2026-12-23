import { useRef, useState } from "react";
import { fetchList, parseListLink, PRESET_LISTS, sameList, type ListRef } from "../shared/lists";
import type { ProblemList } from "../shared/types";

interface Props {
  selected: ProblemList | undefined;
  onChange: (selected: ProblemList | undefined) => void;
  /** Link typed but not loaded yet. Owned by the form so Start can't silently ignore it. */
  link: string;
  onLinkChange: (link: string) => void;
  loading: boolean;
  onLoadingChange: (loading: boolean) => void;
  /** Problems in the list that OAMax can pick, before topics and difficulties. */
  usable: number;
  /** Problems left after topics and difficulties. */
  matching: number;
}

export default function ListPicker({
  selected,
  onChange,
  link,
  onLinkChange,
  loading,
  onLoadingChange,
  usable,
  matching,
}: Props) {
  const [error, setError] = useState<string | null>(null);
  // Only the latest request counts, so changing your mind mid-load is safe.
  const latest = useRef(0);

  async function load(ref: ListRef, name?: string) {
    const request = ++latest.current;
    setError(null);
    onLoadingChange(true);
    try {
      const list = await fetchList(ref);
      if (request !== latest.current) return;
      onChange(name ? { ...list, name } : list);
      onLinkChange("");
    } catch (err) {
      if (request === latest.current) setError((err as Error).message);
    } finally {
      if (request === latest.current) onLoadingChange(false);
    }
  }

  function loadLink(text: string) {
    const ref = parseListLink(text);
    if (ref) load(ref);
    else setError("That's not a LeetCode list link.");
  }

  /** Forgets any load in flight, keeping whatever is already selected. */
  function cancel() {
    latest.current++;
    onLoadingChange(false);
    setError(null);
  }

  function clear() {
    cancel();
    onChange(undefined);
  }

  const custom = selected && !PRESET_LISTS.some((p) => sameList(selected, p)) ? [selected] : [];

  return (
    <div className="lists">
      <div className="chips">
        {[...PRESET_LISTS, ...custom].map((l) => {
          const on = sameList(selected, l);
          // Going back to the selected list mid-load cancels the load instead of clearing it.
          const press = () => (!on ? load(l, l.name) : loading ? cancel() : clear());
          return (
            <button
              key={`${l.kind}/${l.slug}`}
              type="button"
              className={`chip ${on ? "on" : ""}`}
              aria-pressed={on}
              onClick={press}
            >
              {l.name}
            </button>
          );
        })}
      </div>
      <input
        type="text"
        placeholder="Paste a LeetCode list link"
        aria-label="LeetCode list link"
        value={link}
        onChange={(e) => {
          onLinkChange(e.target.value);
          setError(null);
        }}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || !link.trim()) return;
          e.preventDefault(); // load the list instead of starting the session
          loadLink(link);
        }}
      />
      {link.trim() && !loading && (
        <div className="row">
          <button type="button" className="link" onClick={() => loadLink(link)}>
            Load list
          </button>
        </div>
      )}
      <div role="status">
        {loading ? (
          <p className="muted hint">Loading list…</p>
        ) : error ? (
          <p className="error hint">{error}</p>
        ) : (
          selected && <Summary total={selected.slugs.length} usable={usable} matching={matching} />
        )}
      </div>
    </div>
  );
}

function Summary({ total, usable, matching }: { total: number; usable: number; matching: number }) {
  if (usable === 0)
    return <p className="error hint">Every problem in this list is premium or too new.</p>;
  if (matching === 0)
    return <p className="error hint">Nothing in this list matches those filters.</p>;
  return (
    <p className="muted hint">
      {usable === total
        ? `${total} problem${total === 1 ? "" : "s"}`
        : `${usable} of ${total} problems usable, the rest are premium or too new`}
      {matching < usable && ` · ${matching} match${matching === 1 ? "es" : ""} your filters`}
    </p>
  );
}
