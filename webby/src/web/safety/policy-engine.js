import { SourceError, siteRoot } from './local-checks.js';
import { activeSignals } from './observation-store.js';
import { getUserData } from '../../core/user-data.js';

const reasons = {
  malware: 'مؤشر على برمجيات ضارة',
  social_engineering: 'تحذير من محاولة خداع',
  unwanted: 'برمجيات غير مرغوب فيها',
  spam: 'تحذير من محتوى مزعج',
  user_report: 'بلاغ محلي يحتاج إلى مراجعة',
  rate_limit: 'طلبت الاستضافة الانتظار قبل المحاولة التالية'
};

export async function inspectSource(address) {
  const site = siteRoot(address);
  const { entries, lists } = await activeSignals(site);
  const malware = entries.filter(row => row.type === 'malware');
  const throttle = entries.find(row => row.type === 'rate_limit');
  const warnings = entries.filter(row => row.type !== 'rate_limit' && row.type !== 'malware');
  let action = 'show_normal';
  // The protocol's strongest isolation is still reversible and expires.
  if (malware.length >= 2) action = 'isolate_permanent';
  else if (malware.length) action = 'isolate_temporary';
  else if (warnings.length >= 2 || warnings.some(row => row.type === 'social_engineering')) action = 'warn_dialog';
  else if (warnings.length) action = 'warn_badge';
  return {
    address: site.href, action,
    transport: site.protocol === 'https:' ? 'https' : 'local_test',
    reputation: lists.length ? 'local_lists' : 'unavailable',
    listCount: lists.length,
    retryAt: throttle?.expires_at || null,
    observations: entries.map(({ source, type, observed_at, expires_at }) => ({
      source, type, observed_at, expires_at, reason: reasons[type]
    }))
  };
}

// Acknowledgement is scoped to one read and this exact set of warnings.
// Re-check locally after I/O in case a decision changed in another tab.
export async function allowSource(site, confirmWarning, acknowledged) {
  const safety = await inspectSource(site);
  const { blocked_sources: blocked, source_filters: filters } = getUserData();
  if (Array.isArray(blocked) && (blocked.includes(safety.address) || blocked.includes(new URL(safety.address).hostname))) {
    throw new SourceError('blocked', 'هذا الموقع ضمن قائمة المصادر المحظورة.');
  }
  if (filters?.[safety.address] === false) {
    throw new SourceError('disabled', 'عطّلت هذا المصدر. يمكنك تفعيله من سجل المصادر المكتشفة.');
  }
  if (safety.action.startsWith('isolate_')) {
    throw new SourceError('isolated', 'المصدر معزول محلياً بسبب مؤشرات على برمجيات ضارة.', { safety });
  }
  if (safety.retryAt) {
    throw new SourceError('rate_limit', reasons.rate_limit, { safety });
  }
  if (safety.action === 'warn_dialog') {
    const unchanged = acknowledged?.address === safety.address &&
      JSON.stringify(acknowledged.observations) === JSON.stringify(safety.observations);
    if (!unchanged && await confirmWarning?.(structuredClone(safety)) !== true) {
      throw new SourceError('confirmation', 'يلزم تأكيد قراءة هذا المصدر بعد مراجعة التحذيرات.', { safety });
    }
    if (!unchanged) return allowSource(site, undefined, safety);
  }
  return safety;
}
