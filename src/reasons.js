'use strict';

/**
 * قائمة النقاط الثابتة — المصدر الوحيد للحقيقة.
 *
 * النقاط مش بتتكتب بالإيد في الفورم: المدير بيختار البند،
 * والسيرفر هو اللي بيحدد النقاط من البند ده.
 * البند الأخير «مخصص» هو الوحيد اللي المدير بيحدد نقاطه بنفسه،
 * وبشرط إنه يكتب السبب.
 */

const CUSTOM_ID = 'custom';

const REASONS = [
  { id: 'early-delivery', label: 'التسليم قبل الموعد', points: 4 },
  { id: 'delivered', label: 'تسليم المطلوب', points: 1 },
  { id: 'late-delivery', label: 'تأخير التسليم', points: -5 },
  { id: 'meeting-summary-delivered', label: 'تسليم ملخص الميتنج', points: 2 },
  { id: 'meeting-summary-late', label: 'تأخير تسليم ملخص الميتنج', points: -1 },
  { id: 'meeting-summary-missing', label: 'عدم تسليم ملخص الميتنج', points: -3 },
  { id: 'lectures-watched', label: 'سماع المحاضرات', points: 3 },
  { id: 'lecture-ignored', label: 'تجاهل المحاضرة', points: -5 },
  { id: 'exam-by-ai', label: 'حل الامتحان بواسطة AI', points: -10 },
  { id: 'work-mastery', label: 'إتقان العمل', points: 5 },
  { id: 'attended-on-time', label: 'حضور في الموعد', points: 2 },
  { id: 'no-show', label: 'عدم الحضور', points: -4 },
  { id: 'active-in-group', label: 'المشاركة الفعالة في الجروب', points: 3 },
  { id: 'inactive-in-group', label: 'عدم المشاركة في الجروب', points: -4 },
  { id: 'helped-others', label: 'إفادة الغير', points: 6 },
  { id: CUSTOM_ID, label: 'مخصص', points: null },
];

const REASON_BY_ID = new Map(REASONS.map((reason) => [reason.id, reason]));

function getReason(id) {
  if (typeof id !== 'string') return null;
  return REASON_BY_ID.get(id) || null;
}

function isCustom(id) {
  return id === CUSTOM_ID;
}

/** النسخة اللي بتتبعت للمتصفح: من غير أي أسرار، وبنفس الترتيب. */
function publicReasons() {
  return REASONS.map((reason) => ({
    id: reason.id,
    label: reason.label,
    points: reason.points,
    custom: reason.id === CUSTOM_ID,
  }));
}

module.exports = { REASONS, CUSTOM_ID, getReason, isCustom, publicReasons };
