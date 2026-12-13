// 웹 배포본 전용 TDSMobileAITProvider 대체 (tdsMobile.tsx 참고)
import type { ReactNode } from 'react';
import { useToastStore } from './tdsMobile';

/** 토스트 출력만 담당 */
export function TDSMobileAITProvider({ children }: { children?: ReactNode }) {
  const message = useToastStore((s) => s.message);
  return (
    <>
      {children}
      {message && (
        <div className="wtoast" role="status">
          {message}
        </div>
      )}
    </>
  );
}
