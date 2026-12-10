import { useState, useEffect } from 'react';
import { collection, onSnapshot } from 'firebase/firestore';
import { db, isFirebaseConfigured } from '../config/firebase';
import { services as defaultServices } from '../config/services';

const sortServices = (rows) =>
  [...rows].sort((a, b) => (a.order ?? 999) - (b.order ?? 999) || String(a.title || '').localeCompare(String(b.title || '')));

/**
 * Live services catalog backed by Firestore `services` collection,
 * falling back to the static `defaultServices` list until seeded or offline.
 */
export function useServicesCatalog() {
  const [services, setServices] = useState(defaultServices);
  const [loading, setLoading] = useState(isFirebaseConfigured);

  useEffect(() => {
    if (!isFirebaseConfigured) {
      setLoading(false);
      return;
    }
    const unsub = onSnapshot(
      collection(db, 'services'),
      (snap) => {
        if (!snap.empty) {
          const rows = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
          setServices(sortServices(rows));
        } else {
          setServices(defaultServices);
        }
        setLoading(false);
      },
      () => {
        setServices(defaultServices);
        setLoading(false);
      },
    );
    return unsub;
  }, []);

  return { services, loading };
}
