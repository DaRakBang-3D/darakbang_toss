// 웹 배포본 전용 TDS 대체. TDS는 앱인토스 안에서만 쓸 수 있어서(라이선스 검사) --mode web 빌드에서 이 파일로 alias한다.
// 쓰는 props만 흉내 낸다. 토스 빌드에는 들어가지 않는다.
import type { ChangeEvent, ReactNode } from 'react';
import { create } from 'zustand';
import './webUi.css';

interface ButtonProps {
  children?: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  loading?: boolean;
  display?: 'full' | 'inline';
  size?: 'small' | 'medium' | 'large';
  variant?: 'fill' | 'weak';
  color?: 'primary' | 'dark' | 'danger';
}

/** TDS Button 대체 */
export function Button({
  children,
  onClick,
  disabled,
  loading,
  display,
  size = 'medium',
  variant = 'fill',
  color = 'primary',
}: ButtonProps) {
  const cls = [
    'wb',
    `wb--${size}`,
    `wb--${variant}`,
    `wb--${color}`,
    display === 'full' ? 'wb--full' : '',
  ].join(' ');
  return (
    <button className={cls} disabled={disabled || loading} onClick={onClick}>
      {loading ? '…' : children}
    </button>
  );
}

/** TDS Spacing 대체 */
export function Spacing({ size }: { size: number }) {
  return <div style={{ height: size }} />;
}

interface TextFieldProps {
  variant?: string;
  label?: string;
  placeholder?: string;
  value?: string;
  maxLength?: number;
  onChange?: (e: ChangeEvent<HTMLInputElement>) => void;
}

/** TDS TextField 대체 */
export function TextField({ label, placeholder, value, maxLength, onChange }: TextFieldProps) {
  return (
    <label className="wtf">
      {label && <span className="wtf__label">{label}</span>}
      <input
        className="wtf__input"
        placeholder={placeholder}
        value={value}
        maxLength={maxLength}
        onChange={onChange}
      />
    </label>
  );
}

function TopRoot({ title, subtitleBottom }: { title?: ReactNode; subtitleBottom?: ReactNode }) {
  return (
    <header className="wtop">
      {title}
      {subtitleBottom}
    </header>
  );
}

/** TDS Top 대체 */
export const Top = Object.assign(TopRoot, {
  TitleParagraph: ({ children }: { children?: ReactNode; size?: number }) => (
    <h1 className="wtop__title">{children}</h1>
  ),
  SubtitleParagraph: ({ children }: { children?: ReactNode }) => <p className="wtop__sub">{children}</p>,
});

/** TDS List 대체 */
export function List({ children }: { children?: ReactNode }) {
  return <div className="wlist">{children}</div>;
}

function ListRowRoot({
  contents,
  right,
  onClick,
}: {
  contents?: ReactNode;
  right?: ReactNode;
  onClick?: () => void;
}) {
  return (
    <div className="wlist__row" onClick={onClick}>
      <div style={{ flex: 1 }}>{contents}</div>
      {right}
    </div>
  );
}

/** TDS ListRow 대체 */
export const ListRow = Object.assign(ListRowRoot, {
  Texts: ({ top, bottom }: { type?: string; top?: ReactNode; bottom?: ReactNode }) => (
    <div>
      <div>{top}</div>
      <div className="wtop__sub">{bottom}</div>
    </div>
  ),
});

interface ToastState {
  message: string | null;
  show: (message: string) => void;
}

/** 토스트 하나만 띄운다 (TDS 동작과 동일) */
export const useToastStore = create<ToastState>((set) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    message: null,
    show: (message) => {
      clearTimeout(timer);
      set({ message });
      timer = setTimeout(() => set({ message: null }), 2200);
    },
  };
});

/** TDS useToast 대체 */
export function useToast() {
  return { openToast: useToastStore((s) => s.show) };
}
