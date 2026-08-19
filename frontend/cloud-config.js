/*
 * إعدادات الواجهة العامة لـ SABA.
 *
 * قبل النشر، انسخ هذا الملف إلى cloud-config.js وضع بيانات مشروعك الجديد فقط:
 * 1) رابط المشروع: https://<project-ref>.supabase.co
 * 2) Publishable Key من: Supabase Dashboard > Settings > API Keys
 *
 * لا تضع هنا مطلقاً SUPABASE_SERVICE_ROLE_KEY أو SB_SECRET أو ENCRYPTION_KEY.
 * هذا الملف يُنشر مع الواجهة ويستطيع زائر الموقع قراءته.
 */
window.SABA_SUPABASE_CONFIG = {
  url: 'https://YOUR_PROJECT_REF.supabase.co',
  publishableKey: 'YOUR_SUPABASE_PUBLISHABLE_KEY',
};
