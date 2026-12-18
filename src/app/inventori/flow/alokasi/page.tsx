import { Suspense } from 'react';

import GiftAllocationForm from '@/components/GiftAllocationForm';

// Suspense wajib karena form membaca query string lewat useSearchParams.
export default function AlokasiHadiahPage() {
  return (
    <Suspense fallback={null}>
      <GiftAllocationForm />
    </Suspense>
  );
}
