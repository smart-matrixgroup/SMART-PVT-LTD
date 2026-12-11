/**
 * Formats an admin user object or stored attribution string (recordedBy, reviewedBy,
 * createdBy, updatedBy, generatedBy, etc.) so admin emails (e.g. admin@findmysmart.com)
 * display as "Admin" instead of raw email addresses across Smart ERP.
 */
export function formatAdminName(value, fallback = 'Admin') {
  if (value && typeof value === 'object') {
    const dn = String(value.displayName || value.name || '').trim();
    if (dn && !dn.includes('@')) return dn;
    return fallback;
  }
  const s = String(value ?? '').trim();
  if (!s) return fallback;

  // Replace embedded admin emails (e.g. "Client receipt — verified by admin@findmysmart.com")
  const cleaned = s.replace(/\b[A-Za-z0-9._%+-]+@(?:findmysmart|smart)\.com\b/gi, 'Admin');
  if (cleaned !== s) return cleaned;

  // If the value itself is an email address, display "Admin" (or caller's fallback)
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) return fallback || 'Admin';

  return s;
}
