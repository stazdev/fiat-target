"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Check, ChevronDown } from "lucide-react";

type Option<Value extends string> = { value: Value; label: string; detail?: string };

export function Dropdown<Value extends string>({ label, value, options, onChange, display, variant = "field", disabled = false }: {
  label: string;
  value: Value;
  options: readonly Option<Value>[];
  onChange: (value: Value) => void;
  display?: ReactNode;
  variant?: "field" | "currency" | "market";
  disabled?: boolean;
}) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const search = useRef({ text: "", at: 0 });
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const selected = Math.max(0, options.findIndex(option => option.value === value));

  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [open]);

  useEffect(() => {
    const menu = list.current;
    const item = menu?.children[active] as HTMLElement | undefined;
    if (!menu || !item) return;
    const top = item.offsetTop;
    const bottom = top + item.offsetHeight;
    if (top < menu.scrollTop) menu.scrollTop = top;
    if (bottom > menu.scrollTop + menu.clientHeight) menu.scrollTop = bottom - menu.clientHeight;
  }, [open, active]);

  function select(index: number) {
    setOpen(false);
    onChange(options[index].value);
    trigger.current?.focus();
  }

  function handleKey(event: KeyboardEvent<HTMLButtonElement>) {
    switch (event.key) {
      case "ArrowDown":
      case "ArrowUp":
        event.preventDefault();
        setActive(open ? (active + (event.key === "ArrowDown" ? 1 : options.length - 1)) % options.length : selected);
        setOpen(true);
        return;
      case "Home":
      case "End":
        event.preventDefault();
        setActive(event.key === "Home" ? 0 : options.length - 1);
        setOpen(true);
        return;
      case "Enter":
      case " ":
        event.preventDefault();
        if (open) select(active);
        else { setActive(selected); setOpen(true); }
        return;
      case "Escape":
        if (open) {
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
        }
        return;
      case "Tab":
        setOpen(false);
        return;
    }

    if (event.key.length === 1 && !event.altKey && !event.ctrlKey && !event.metaKey) {
      const at = Date.now();
      const typed = (at - search.current.at < 650 ? search.current.text : "") + event.key.toLowerCase();
      search.current = { text: typed, at };
      const match = options.findIndex(option => [option.label, option.value].some(part => part.toLowerCase().startsWith(typed)));
      if (match >= 0) {
        event.preventDefault();
        setActive(match);
        setOpen(true);
      }
    }
  }

  return <div ref={root} className={`dropdown dropdown-${variant}`}>
    <button ref={trigger} type="button" className="dropdown-trigger" disabled={disabled} role="combobox"
      aria-label={label} aria-haspopup="listbox" aria-expanded={open} aria-controls={`${id}-options`}
      aria-activedescendant={open ? `${id}-option-${active}` : undefined}
      onBlur={event => { if (!root.current?.contains(event.relatedTarget)) setOpen(false); }}
      onClick={() => { if (!open) setActive(selected); setOpen(!open); }} onKeyDown={handleKey}>
      <span className="dropdown-value">{display ?? options[selected].label}</span>
      <ChevronDown aria-hidden="true" className="dropdown-chevron" size={16} />
    </button>
    <ul ref={list} id={`${id}-options`} role="listbox" aria-label={label} hidden={!open} className="dropdown-options">
      {options.map((option, index) => <li key={option.value} role="option" id={`${id}-option-${index}`}
        aria-selected={option.value === value} data-active={index === active} className="dropdown-option"
        onMouseDown={event => event.preventDefault()} onClick={() => select(index)}>
        <span><strong>{option.label}</strong>{option.detail && <small>{option.detail}</small>}</span>
        {option.value === value && <Check size={16} aria-hidden="true" />}
      </li>)}
    </ul>
  </div>;
}
