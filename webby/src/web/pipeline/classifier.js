// Phase 7: Classify items into Webby Taxonomy
// Tag only — user decides what to filter

export const WEBBY_TAXONOMY = [
  'art', 'animation', 'photography', 'design',
  'technology', 'programming', 'science',
  'education', 'documentary', 'news',
  'music', 'film', 'gaming',
  'nature', 'history', 'other',
];

const CATEGORY_LABELS = {
  art: 'فن',
  animation: 'أنيميشن',
  photography: 'تصوير',
  design: 'تصميم',
  technology: 'تقنية',
  programming: 'برمجة',
  science: 'علوم',
  education: 'تعليم',
  documentary: 'وثائقي',
  news: 'أخبار',
  music: 'موسيقى',
  film: 'سينما',
  gaming: 'ألعاب',
  nature: 'طبيعة',
  history: 'تاريخ',
  other: 'أخرى',
};

// Keywords per category — Arabic + English + a few others
const KEYWORDS = {
  art: ['art','painting','drawing','illustration','artwork','رسم','فن','لوحة','رسومات'],
  animation: ['animation','anime','cartoon','motion','animated','أنمي','رسوم متحركة','تحريك'],
  photography: ['photography','photo','camera','lens','shot','تصوير','صورة','فوتوغرافيا','كاميرا'],
  design: ['design','graphic','typography','ux','ui','poster','تصميم','جرافيك','بوستر'],
  technology: ['tech','software','hardware','device','gadget','تقنية','تكنولوجيا','جهاز','برامج'],
  programming: ['code','coding','programming','developer','script','برمجة','كود','مبرمج','برمجة'],
  science: ['science','physics','chemistry','biology','research','علوم','فيزياء','كيمياء','أحياء','بحث'],
  education: ['tutorial','course','learn','lesson','class','guide','تعليم','درس','دورة','تعلم','شرح'],
  documentary: ['documentary','وثائقي','تسجيلي'],
  news: ['news','report','breaking','أخبار','تقرير','عاجل'],
  music: ['music','song','audio','sound','melody','موسيقى','أغنية','صوت','لحن'],
  film: ['film','movie','cinema','cinematic','فيلم','سينما'],
  gaming: ['game','gaming','esports','لعبة','ألعاب','جيمنج'],
  nature: ['nature','wildlife','animal','plant','طبيعة','حيوان','نبات','بيئة'],
  history: ['history','historical','ancient','تاريخ','تاريخي','قديم','أثري'],
};

export function classify(item) {
  const text = [
    item.title || '',
    item.description || '',
    ...(item.tags || []),
  ].join(' ').toLowerCase();

  if (!text.trim()) return 'other';

  let best = { category: 'other', score: 0 };
  for (const [cat, kws] of Object.entries(KEYWORDS)) {
    let score = 0;
    for (const kw of kws) {
      if (text.includes(kw)) score++;
    }
    if (score > best.score) best = { category: cat, score };
  }
  return best.category;
}

export function classifyBatch(items) {
  return items.map(item => {
    if (item.category && item.category !== 'other') return item;
    return { ...item, category: classify(item) };
  });
}

export function getCategoryLabel(cat) {
  return CATEGORY_LABELS[cat] || cat;
}