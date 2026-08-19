(() => {
  'use strict';

  const phrases = {
    'SABA Manager': 'SABA Manager',
    'DOCKER-READY • NODE.JS 22': 'جاهز لـ Docker • Node.js 22',
    'User Manager': 'يوزرمنجر',
    'A focused control panel for MikroTik hotspot vouchers, profiles, active users, and clients.': 'لوحة تحكم مركزة لكروت MikroTik وملفات الكروت والنشطين حالياً.',
    'Voucher lifecycle': 'إدارة الكروت', 'Hotspot profiles': 'ملفات الكروت', 'Active-session control': 'إدارة النشطين حالياً', 'Saved connections': 'أجهزة MikroTik المحفوظة',
    'ROUTEROS API': 'واجهة RouterOS API', 'Connect a router': 'الاتصال بالراوتر', 'Your credentials remain server-side and are encrypted when you choose to save a connection.': 'تظل بيانات الدخول على الخادم وتُشفّر عند حفظ الاتصال.',
    'Connection label': 'اسم الاتصال', 'Router host': 'عنوان الراوتر', 'API port': 'منفذ API', 'Username': 'اسم المستخدم', 'Password': 'كلمة المرور', 'Hotspot login URL': 'رابط تسجيل دخول الهوتسبوت',
    'Required only for QR codes.': 'مطلوب لرموز QR فقط.', 'Remember this connection': 'تذكر هذا الاتصال', 'Use TLS API': 'استخدام API عبر TLS', '(typically port 8729)': '(عادة المنفذ 8729)', 'Test connection & enter': 'اختبر الاتصال وادخل',
    'or use a saved connection': 'أو اختر جهاز MikroTik محفوظاً', 'No saved connections': 'لا توجد أجهزة MikroTik محفوظة', 'Connect': 'اتصال', 'Delete selected saved connection': 'حذف الاتصال المحفوظ المحدد', 'Delete': 'حذف', 'This web app requires the container to reach your router’s API port.': 'يجب أن يتمكن الحاوي من الوصول إلى منفذ API في الراوتر.',
    'Dashboard': 'لوحة التحكم', 'Vouchers': 'إنشاء كروت', 'Profiles': 'ملفات الكروت', 'Clients': 'النشطين حالياً', 'UM Generate': 'إنشاء كروت يوزرمنجر', 'UM Templates': 'قوالب يوزرمنجر', 'UM Sessions': 'جلسات يوزرمنجر', 'UM Report': 'التقارير المالية', 'Old Cards': 'الكروت القديمة', 'UM Library': 'الملفات المحفوظة', 'Not connected': 'غير متصل', 'Disconnect': 'قطع الاتصال', 'OVERVIEW': 'نظرة عامة', 'Refresh data': 'تحديث البيانات', 'Contacting MikroTik…': 'جارٍ الاتصال بـ MikroTik…', 'Please wait': 'يرجى الانتظار',
    'Active users': 'النشطين حالياً', 'Clients': 'النشطين حالياً', 'Vouchers': 'إنشاء كروت', 'Profiles': 'ملفات الكروت', 'Current hotspot sessions': 'جلسات الهوتسبوت الحالية', 'Authorized hotspot hosts': 'أجهزة الهوتسبوت المصرح بها', 'Router user records': 'سجلات مستخدمي الراوتر', 'Hotspot packet profiles': 'ملفات حزم الهوتسبوت',
    'Active hotspot users': 'مستخدمو الهوتسبوت النشطون', 'Disconnect an active session without deleting its voucher.': 'افصل جلسة نشطة دون حذف القسيمة.', 'Host': 'المضيف', 'User': 'المستخدم', 'Uptime': 'مدة الاستخدام', 'IP address': 'عنوان IP', 'MAC address': 'عنوان MAC', 'Description': 'الوصف',
    'Create voucher': 'إنشاء كرت', 'Add one hotspot account with a time and data quota.': 'أضف حساب هوتسبوت واحداً بحد زمني وحد بيانات.', 'Optional note': 'ملاحظة اختيارية', 'Uptime limit': 'حد مدة الاستخدام', 'Unlimited': 'غير محدود', '1 hour': 'ساعة واحدة', '2 hours': 'ساعتان', '6 hours': '6 ساعات', '12 hours': '12 ساعة', '1 day': 'يوم واحد', '7 days': '7 أيام', '30 days': '30 يوماً', 'Data quota (GB)': 'حصة البيانات (GB)', 'Profile': 'ملف الكروت', 'Load profiles first': 'حمّل ملفات الكروت أولاً', 'Create voucher': 'إنشاء كرت',
    'Generate voucher batch': 'إنشاء دفعة كروت', 'Create up to 50 random voucher codes in one operation.': 'أنشئ حتى 50 رمز كرت عشوائياً بعملية واحدة.', 'Quantity': 'الكمية', 'Credential mode': 'وضع بيانات الدخول', 'Username = password': 'اسم المستخدم = كلمة المرور', 'Separate passwords': 'كلمات مرور منفصلة', 'Batch description': 'وصف الدفعة', 'Generate batch': 'إنشاء الدفعة',
    'Voucher list': 'قائمة الكروت', 'Passwords are intentionally hidden here. Open the QR action for a single voucher when needed.': 'تُخفى كلمات المرور هنا عمداً. افتح إجراء QR لكرت واحد عند الحاجة.', 'Name': 'الاسم', 'Quota': 'الحصة', 'Used': 'المستخدم',
    'Create hotspot profile': 'إنشاء ملف كروت هوتسبوت', 'Profiles retain the legacy idle, keepalive, refresh, and cookie defaults.': 'تحافظ الملفات على قيم المهلة والخمول والتحديث وملفات الارتباط الافتراضية القديمة.', 'Profile name': 'اسم ملف الكروت', 'Shared users': 'المستخدمون المشتركون', 'Upload rate': 'سرعة الرفع', 'Download rate': 'سرعة التنزيل', 'Create profile': 'إنشاء الملف', 'COMPATIBILITY NOTE': 'ملاحظة توافق', 'Legacy packet defaults': 'القيم الافتراضية القديمة',
    'Hotspot profiles': 'ملفات الكروت', 'Idle timeout': 'مهلة الخمول', 'Rate limit': 'حد السرعة', 'MAC cookie': 'ملف ارتباط MAC', 'Address list': 'قائمة العناوين', 'Hotspot clients': 'النشطين حالياً', 'Remove a client to clear both its active session and hotspot host record.': 'احذف عميلاً لمسح جلسته النشطة وسجل مضيف الهوتسبوت.', 'Status': 'الحالة',
    'Saved router connections': 'أجهزة MikroTik المحفوظة', 'Connection passwords are encrypted in the persistent Docker data volume.': 'كلمات مرور الاتصال مشفرة في وحدة بيانات Docker الدائمة.', 'Label': 'التسمية', 'API type': 'نوع API', 'Updated': 'آخر تحديث',
    'LIVE PREVIEW': 'معاينة مباشرة', 'Voucher card': 'الكرت', 'Preview updates from the selected print template and card settings.': 'تتحدث المعاينة وفق قالب الطباعة المختار وإعدادات الكرت.', 'CURRENT BATCH': 'الدفعة الحالية', 'Generated cards (0)': 'الكروت المنشأة (0)', 'Generate cards to review, export, save as PDF, or import later.': 'أنشئ كروت للمراجعة أو التصدير أو الحفظ كـ PDF أو الاستيراد لاحقاً.', 'Card number': 'رقم الكرت', 'Customer': 'العميل', 'No cards have been generated in this browser session.': 'لم تُنشأ أي كروت في جلسة المتصفح هذه.', 'Comment': 'تعليق',
    'Import to MikroTik': 'استيراد إلى MikroTik', 'Resume import to MikroTik': 'استئناف الاستيراد إلى MikroTik', 'Open saved batch': 'فتح الدفعة المحفوظة', 'Save TXT': 'حفظ TXT', 'Save Excel CSV': 'حفظ CSV لـ Excel', 'Save MikroTik script': 'حفظ سكربت MikroTik', 'Save PDF': 'حفظ PDF', 'Import status: waiting for a saved batch.': 'حالة الاستيراد: بانتظار دفعة محفوظة.', 'Create and save a local batch first; no card is sent to MikroTik before you choose Import.': 'أنشئ واحفظ دفعة محلية أولاً؛ لا تُرسل أي كرت إلى MikroTik قبل اختيار الاستيراد.',
    'CARD GENERATION': 'إنشاء كروت يوزرمنجر', 'Generate numbers and passwords': 'إنشاء الأرقام وكلمات المرور', 'Profiles and customers are stored locally after the first sync.': 'تُحفظ ملفات يوزرمنجر والعملاء محلياً بعد أول مزامنة من MikroTik.', 'Sync profiles & customers': 'مزامنة الملفات والعملاء', 'Optional card prefix': 'بادئة الكرت الاختيارية', 'letters/numbers, stays before a random secure suffix': 'حروف/أرقام، تُضاف قبل لاحقة عشوائية آمنة', 'Card type': 'نوع الكرت', 'Mixed letters + numbers': 'حروف وأرقام', 'Numbers only': 'أرقام فقط', 'Letters only': 'حروف فقط', 'Total card length': 'طول رقم الكرت', 'Password type': 'نوع كلمة المرور', 'Separate random password': 'كلمة مرور عشوائية منفصلة', 'Same as username': 'نفس اسم المستخدم', 'Empty password': 'كلمة مرور فارغة', 'Password length': 'طول كلمة المرور', 'Number of cards': 'عدد الكروت', 'User Manager profile': 'ملف يوزرمنجر', 'Batch note stored when you import later': 'ملاحظة للدفعة تُحفظ عند الاستيراد لاحقاً', 'e.g. BRANCH': 'مثال: BRANCH', '(optional)': '(اختياري)', 'optional': 'اختياري', 'Comment (optional)': 'تعليق (اختياري)',
    'PRINT OPTIONS': 'خيارات الطباعة', 'Voucher output': 'مخرجات الكرت', 'Active print template': 'قالب الطباعة النشط', 'Default voucher layout': 'تخطيط الكرت الافتراضي', 'Print serial number': 'طباعة الرقم التسلسلي', 'Serial starts at': 'بداية الرقم التسلسلي', 'Print date': 'طباعة التاريخ', 'Print custom text': 'طباعة نص مخصص', 'Print password': 'طباعة كلمة المرور', 'Print profile': 'طباعة ملف الكروت', 'Generate locally, save PDF & script': 'إنشاء محلياً وحفظ PDF والسكربت',
    'LOCAL BATCH LIBRARY': 'الملفات المحفوظة', 'Saved PDF and RouterOS scripts': 'الملفات المحفوظة: ملفات الطباعة وسكربتات الاستيراد', 'Refresh library': 'تحديث الملفات المحفوظة', 'Batch': 'الدفعة', 'Created': 'تاريخ الإنشاء', 'Cards': 'الكروت', 'Profile / customer': 'ملف الكروت / العميل', 'PDF grid': 'شبكة PDF', 'Import status': 'حالة الاستيراد', 'Actions': 'الإجراءات',
    'PRINT TEMPLATE': 'قالب الطباعة', 'Voucher layout editor': 'محرر تخطيط الكرت', 'Layout name': 'اسم التخطيط', 'Linked UM profile': 'ملف يوزرمنجر المرتبط', 'No linked profile': 'لا يوجد ملف يوزرمنجر مرتبط', 'Optional text': 'نص اختياري', 'Background color': 'لون الخلفية', 'Background image': 'صورة الخلفية', 'Remove background image': 'إزالة صورة الخلفية', 'Image size (%)': 'حجم الصورة (%)', 'Image X position (%)': 'موضع الصورة X (%)', 'Image Y position (%)': 'موضع الصورة Y (%)', 'Print columns': 'أعمدة الطباعة', 'Print rows': 'صفوف الطباعة', 'Card spacing (mm)': 'تباعد الكروت (مم)', 'Print card border': 'طباعة إطار الكرت', 'Border thickness (px)': 'سماكة الإطار (px)', 'Border color': 'لون الإطار', 'Card number': 'رقم الكرت', 'Serial': 'تسلسل', 'Date': 'التاريخ', 'X position': 'موضع X', 'Y position': 'موضع Y', 'Font size': 'حجم الخط', 'Color': 'اللون', 'Weight': 'سماكة الخط', 'Regular': 'عادي', 'Medium': 'متوسط', 'Semibold': 'شبه عريض', 'Bold': 'عريض', 'Extra bold': 'عريض جداً', 'Alignment': 'المحاذاة', 'Left': 'يسار', 'Center': 'توسيط', 'Right': 'يمين', 'Rotation': 'الدوران', 'Save print template': 'حفظ قالب الطباعة', 'IMAGE VOUCHER PREVIEW': 'معاينة صورة الكرت', 'Voucher on your image': 'الكرت على صورتك', 'Saved print templates': 'قوالب الطباعة المحفوظة',
    'User Manager sessions': 'تقارير الاستخدام', 'Search': 'بحث', 'Filter by': 'تصفية حسب', 'Value': 'القيمة', 'Group by': 'تجميع حسب', 'Sort by': 'الفرز حسب', 'Advanced display options': 'خيارات العرض المتقدمة', 'Newest first': 'الأحدث أولاً', 'Clear view': 'مسح العرض', 'All columns': 'كل الأعمدة', 'All values': 'كل القيم', 'No grouping': 'بدون تجميع', 'NAS port': 'أجهزة البث', 'NAS port ID': 'أجهزة البث', 'Started': 'بدأت', 'Ended': 'انتهت', 'Traffic': 'البيانات',
    'User Manager report': 'التقارير المالية', 'No report data is loaded yet. Select Reload from MikroTik when you want to fetch it.': 'لم يتم تحميل بيانات التقرير بعد. اختر «إعادة التحميل من MikroTik» فقط عندما تريد الجلب.', 'No User Manager report rows were returned by the router.': 'لم يُرجع الراوتر أي صفوف للتقارير المالية.', 'From date': 'من تاريخ', 'To date': 'إلى تاريخ', 'Apply local date analysis': 'تطبيق تحليل التاريخ المحلي', 'Reload from MikroTik': 'إعادة التحميل من MikroTik', 'Download CSV': 'تنزيل CSV', 'Total cards/users': 'إجمالي الكروت/المستخدمين', 'Total price': 'إجمالي السعر', 'All loaded records': 'كل السجلات المحملة', 'Current report view': 'عرض التقرير الحالي', 'First login date': 'تاريخ أول تسجيل دخول', 'Price': 'السعر',
    'Load cards from MikroTik': 'تحميل الكروت من MikroTik', 'Clear dates': 'مسح التواريخ', 'Delete selected cards': 'حذف الكروت المحددة', 'Select all visible cards': 'تحديد كل الكروت الظاهرة', 'Creation date': 'تاريخ الإنشاء',
    'PDF rows, columns, spacing, and card borders are controlled by the selected print template. Password and profile choices apply only to the new batch you generate.': 'يتحكم قالب الطباعة المختار في صفوف وأعمدة PDF والتباعد وحدود الكرت. وتُطبّق اختيارات كلمة المرور وملف الكرت على الدفعة الجديدة التي تنشئها فقط.',
    'The PDF and script are safely stored locally. Select Import to create these cards on MikroTik.': 'يُحفظ ملف PDF والسكربت محلياً بأمان. اختر «استيراد» لإنشاء هذه الكروت على MikroTik.',
    'List User Manager cards by creation date. Select one or several cards, then delete only the selected cards.': 'اعرض كروت يوزرمنجر حسب تاريخ الإنشاء. حدّد كرتاً واحداً أو عدة كروت، ثم احذف الكروت المحددة فقط.',
    'The page first loads the available User Manager report from MikroTik. Date selection then analyses the already loaded rows locally, without another router request.': 'تُحمّل الصفحة أولاً التقارير المالية المتاحة من MikroTik، ثم يُحلل اختيار التاريخ الصفوف المحمّلة محلياً دون طلب إضافي من الراوتر.',
    'RADIUS accounting sessions. The NAS must send accounting records for this table to contain data.': 'تقارير الاستخدام في يوزرمنجر. يجب أن ترسل أجهزة البث سجلات الاستخدام حتى تظهر البيانات هنا.',
    'Create the printable voucher design. User Manager profiles and customers are saved locally after the first sync.': 'أنشئ تصميم الكرت القابل للطباعة. تُحفظ ملفات يوزرمنجر والعملاء محلياً بعد أول مزامنة.',
    'Upload a background image first. The preview draws only over that image; drag each visible value to position it.': 'ارفع صورة خلفية أولاً. ترسم المعاينة فوق الصورة فقط؛ اسحب كل قيمة ظاهرة لتحديد موضعها.', 'Upload a voucher background image to start the image-only preview.': 'ارفع صورة خلفية للكرت لبدء المعاينة على الصورة فقط.',
    'Choose a layout in UM Generate to apply it automatically for the linked profile.': 'اختر تخطيطاً في «إنشاء كروت يوزرمنجر» ليُطبّق تلقائياً على ملف الكرت المرتبط.',
    'Password and profile print choices are set in UM Generate under Voucher output, so every batch can use the same layout with different output fields.': 'تُحدد خيارات طباعة كلمة المرور وملف الكرت في «إنشاء كروت يوزرمنجر» ضمن «مخرجات الكرت»، لذلك يمكن لكل دفعة استخدام التخطيط نفسه مع حقول إخراج مختلفة.',
    'Synchronizing User Manager profiles and customers from MikroTik…': 'جارٍ مزامنة ملفات يوزرمنجر والعملاء من MikroTik…',
    'Loading saved User Manager profiles and customers…': 'جارٍ تحميل ملفات يوزرمنجر والعملاء المحفوظين…',
    'Loading saved User Manager batches…': 'جارٍ تحميل دفعات يوزرمنجر المحفوظة…',
    'Loading User Manager sessions from MikroTik…': 'جارٍ تحميل تقارير الاستخدام من MikroTik…',
    'Loading old cards from MikroTik…': 'جارٍ تحميل الكروت القديمة من MikroTik…',
    'Loading User Manager report from MikroTik…': 'جارٍ تحميل التقارير المالية من MikroTik…',
    'User Manager report from MikroTik… loaded': 'تم تحميل التقارير المالية من MikroTik',
    'User Manager sessions from MikroTik… loaded': 'تم تحميل تقارير الاستخدام من MikroTik',
    'old cards from MikroTik… loaded': 'تم تحميل الكروت القديمة من MikroTik',
    'saved User Manager batches… loaded': 'تم تحميل دفعات يوزرمنجر المحفوظة',
    'Close': 'إغلاق', 'Working…': 'جارٍ التنفيذ…', 'Ready': 'جاهز', 'Could not load data': 'تعذر تحميل البيانات', 'Data is ready to view': 'البيانات جاهزة للعرض', 'Loading': 'جارٍ تحميل', 'Imported': 'تم الاستيراد', 'Pending review': 'بانتظار المراجعة', 'Importing': 'جارٍ الاستيراد', 'Import failed': 'فشل الاستيراد', 'Paused': 'متوقف مؤقتاً', 'Enabled': 'مفعّل', 'Disabled': 'معطّل', 'Active': 'نشط', 'Closed': 'مغلق', 'Unknown': 'غير معروف', 'No comment': 'لا يوجد تعليق', 'No records found.': 'لا توجد سجلات.',
  };

  const orderedPhrases = Object.keys(phrases).sort((a, b) => b.length - a.length);
  const protectedTags = new Set(['SCRIPT', 'STYLE', 'CODE', 'PRE']);
  const dynamicPatterns = [
    [/^(\d+)\/(\d+) cards confirmed across (\d+)\/(\d+) router chunks$/, (_match, completed, total, chunksDone, chunksTotal) => `${completed}/${total} كرت مؤكَّد ضمن ${chunksDone}/${chunksTotal} دفعات للراوتر`],
    [/^(\d+)\/(\d+) cards confirmed$/, (_match, completed, total) => `${completed}/${total} كرت مؤكَّد`],
    [/^No card has been sent yet$/, () => 'لم تُرسل أي كرت بعد'],
    [/^Import status: sending reviewed cards to MikroTik…$/, () => 'حالة الاستيراد: جارٍ إرسال الكروت المُراجعة إلى MikroTik…'],
    [/^Import status: waiting for a saved batch\.$/, () => 'حالة الاستيراد: بانتظار دفعة محفوظة.'],
    [/^Import status: ready for review\.$/, () => 'حالة الاستيراد: جاهزة للمراجعة.'],
    [/^Import successful: (\d+) card\(s\) created on MikroTik\.$/, (_match, count) => `تم الاستيراد بنجاح: تم إنشاء ${count} كرت على MikroTik.`],
    [/^Import paused: the saved batch can safely resume\.$/, () => 'الاستيراد متوقف مؤقتاً: يمكن استئناف الدفعة المحفوظة بأمان.'],
    [/^(\d+)\/(\d+) cards confirmed\. Each confirmed router chunk is saved locally\. Keep this page open until the result is shown\.$/, (_match, completed, total) => `تم تأكيد ${completed} من أصل ${total} كرت. تُحفظ كل دفعة مؤكدة من الراوتر محلياً. أبقِ هذه الصفحة مفتوحة حتى تظهر النتيجة.`],
    [/^Each confirmed router chunk is saved locally\. Keep this page open until the result is shown\.$/, () => 'تُحفظ كل دفعة مؤكدة من الراوتر محلياً. أبقِ هذه الصفحة مفتوحة حتى تظهر النتيجة.'],
    [/^The router or connection interrupted the import\.$/, () => 'تسبب الراوتر أو الاتصال في مقاطعة الاستيراد.'],
    [/^Select Import again to resume from the last confirmed router chunk\.$/, () => 'اختر «استيراد» مرة أخرى للاستئناف من آخر دفعة مؤكدة في الراوتر.'],
    [/^(\d+) unpredictable cards generated locally\. Their PDF and import script are saved in UM Library; nothing was sent to MikroTik\.$/, (_match, count) => `تم إنشاء ${count} كرت عشوائي محلياً. حُفظ ملف PDF وسكربت الاستيراد في الملفات المحفوظة، ولم يُرسل أي كرت إلى MikroTik.`],
    [/^Import the (\d+) reviewed cards in this batch to MikroTik now\? This creates the User Manager accounts\.$/, (_match, count) => `هل تريد استيراد الكروت المُراجعة وعددها ${count} في هذه الدفعة إلى MikroTik الآن؟ سيؤدي ذلك إلى إنشاء حسابات يوزرمنجر.`],
    [/^Resume this saved import from (.+)\? Cards from completed chunks will not be duplicated\.$/, (_match, progress) => `هل تريد استئناف هذا الاستيراد المحفوظ من ${translateString(progress)}؟ لن تتكرر كروت الدفعات المكتملة.`],
    [/^Import (\d+) reviewed cards from (.+) to MikroTik now\? This creates the User Manager accounts and cannot be undone here\.$/, (_match, count, batchName) => `هل تريد استيراد ${count} كرت مُراجع من الدفعة «${batchName}» إلى MikroTik الآن؟ سيؤدي ذلك إلى إنشاء حسابات يوزرمنجر ولا يمكن التراجع عنه من هنا.`],
    [/^Imported \((\d+)\)$/, (_match, count) => `تم الاستيراد (${count})`],
    [/^Importing (.+)$/, (_match, progress) => `جارٍ الاستيراد: ${translateString(progress)}`],
    [/^Paused (.+)$/, (_match, progress) => `متوقف مؤقتاً: ${translateString(progress)}`],
    [/^(\d+) reviewed cards imported to MikroTik\.$/, (_match, count) => `تم استيراد ${count} كرت مُراجع إلى MikroTik.`],
    [/^(\d+) cards imported to MikroTik\.$/, (_match, count) => `تم استيراد ${count} كرت إلى MikroTik.`],
    [/^MikroTik rejected the import request\.$/, () => 'رفض MikroTik طلب الاستيراد.'],
    [/^Generate and save a local batch before downloading its PDF\.$/, () => 'أنشئ واحفظ دفعة محلية قبل تنزيل ملف PDF الخاص بها.'],
    [/^Choose between 1 and 2,000 cards\.$/, () => 'اختر عدداً بين 1 و2,000 كرت.'],
    [/^Card number length must be between 8 and 24 characters\.$/, () => 'يجب أن يكون طول رقم الكرت بين 8 و24 حرفاً.'],
    [/^Password length must be between 8 and 32 characters for separate passwords\.$/, () => 'يجب أن يكون طول كلمة المرور بين 8 و32 حرفاً لكلمات المرور المنفصلة.'],
    [/^Select a cached User Manager profile before generating\.$/, () => 'اختر ملف يوزرمنجر محفوظاً محلياً قبل الإنشاء.'],
    [/^Delete (\d+) selected User Manager cards\? This cannot be undone\.$/, (_match, count) => `هل تريد حذف ${count} كرتاً محدداً من يوزرمنجر؟ لا يمكن التراجع عن ذلك.`],
    [/^Select at least one card before deletion\.$/, () => 'حدّد كرت واحدة على الأقل قبل الحذف.'],
    [/^(\d+) cards deleted\.$/, (_match, count) => `تم حذف ${count} كرت.`],
    [/^MikroTik could not delete the selected cards\.$/, () => 'تعذر على MikroTik حذف الكروت المحددة.'],
  ];
  const translateString = (raw) => {
    let value = String(raw ?? '');
    // Match complete dynamic messages before generic word replacements can split them.
    for (const [pattern, replacement] of dynamicPatterns) value = value.replace(pattern, replacement);
    for (const english of orderedPhrases) value = value.split(english).join(phrases[english]);
    return value;
  };

  function translateNode(root) {
    if (!root || protectedTags.has(root.nodeName)) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    for (const node of nodes) {
      const parent = node.parentElement;
      if (!parent || protectedTags.has(parent.nodeName)) continue;
      const translated = translateString(node.nodeValue);
      if (translated !== node.nodeValue) node.nodeValue = translated;
    }
    if (root instanceof Element) {
      root.querySelectorAll?.('[placeholder],[title],[aria-label]').forEach((element) => {
        for (const attribute of ['placeholder', 'title', 'aria-label']) {
          if (element.hasAttribute(attribute)) element.setAttribute(attribute, translateString(element.getAttribute(attribute)));
        }
      });
    }
  }

  function compactHint(node) {
    if (!node || node.closest('#um-import-status, .table-summary')) return;
    if (node.dataset.arabicCompact && node.querySelector('.info-toggle')) return;
    const content = node.innerHTML.trim();
    if (!content) return;
    node.dataset.arabicCompact = 'true';
    node.classList.add('compact-info');
    node.innerHTML = `<button type="button" class="info-toggle" aria-expanded="false" aria-label="معلومات" title="معلومات">🛈</button><span class="info-content" hidden>${content}</span>`;
  }

  function compactHints(root = document) {
    root.querySelectorAll?.('.form-hint, .subtle, .card-heading > p:not(.eyebrow), .panel-heading > div > p:not(.eyebrow), .tip-panel > p:not(.eyebrow)').forEach(compactHint);
  }

  document.addEventListener('click', (event) => {
    const toggle = event.target.closest('.info-toggle');
    if (!toggle) return;
    const content = toggle.parentElement?.querySelector('.info-content');
    if (!content) return;
    const open = content.hidden;
    content.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    toggle.textContent = open ? '×' : '🛈';
  });

  const nativeConfirm = window.confirm.bind(window);
  window.confirm = (message) => nativeConfirm(translateString(message));
  document.documentElement.lang = 'ar';
  document.documentElement.dir = 'rtl';
  document.documentElement.classList.add('arabic-ui');
  document.title = 'SABA Manager';
  const run = (root = document.body) => { translateNode(root); compactHints(document); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => run()); else run();
  const observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      for (const node of mutation.addedNodes) {
        if (node.nodeType === Node.ELEMENT_NODE) run(node);
        else if (node.nodeType === Node.TEXT_NODE && node.parentElement) translateNode(node.parentElement);
      }
    }
  });
  document.addEventListener('DOMContentLoaded', () => observer.observe(document.body, { childList: true, subtree: true, characterData: true }));
  window.sabaArabic = { translateString, translateNode };
})();
