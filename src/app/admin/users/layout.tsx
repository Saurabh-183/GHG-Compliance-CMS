import type { ReactNode } from 'react';
import { UsersNavigation } from './UsersNavigation';

export default function UsersLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <UsersNavigation />
      {children}
    </>
  );
}
