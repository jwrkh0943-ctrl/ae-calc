/* Ghaf Tax Lab — UAE small business relief vs 9% corporate tax engine.
 *
 * Rules implemented (checked 3 December 2026):
 *  - Standard rates: 0% on taxable income up to AED 375,000, 9% above (Art 3(1), Federal Decree-Law 47/2022; Cabinet Decision 116/2022).
 *  - Loss relief: brought-forward tax losses capped at 75% of taxable income before relief (Art 37).
 *  - Small Business Relief: revenue <= AED 3,000,000 in the period and every earlier period
 *    (Ministerial Decision 73/2023, Art 2), resident person, not a QFZP and not a member of an
 *    MNE group (Art 3), periods ending on or before 31 Dec 2029 (MD 131/2026 amending Art 2(2)).
 *    Electing treats taxable income as nil; losses and net interest expenditure of that period
 *    are not carried forward (Art 4, 5 of MD 73/2023).
 *  - QFZP: 0% on qualifying income, 9% on other taxable income with no 375,000 band (Art 3(2),
 *    Art 18). De minimis: non-qualifying revenue <= lower of 5% of total revenue and AED 5,000,000
 *    (MD 265/2023 Art 3, MD 229/2025 Art 3). Failing it, or electing out under Article 19, means
 *    the entity is not a QFZP from the beginning of that period and for the following four.
 *  - Natural person: business income is within corporate tax only where turnover exceeds
 *    AED 1,000,000 in a Gregorian calendar year.
 */
(function (root) {
  'use strict';

  var C = {
    threshold: 375000,
    rate: 0.09,
    sbrCap: 3000000,
    sbrEnd: '2029-12-31',
    deMinPct: 0.05,
    deMinCap: 5000000,
    natCap: 1000000,
    lossCap: 0.75
  };

  function num(v) {
    var n = typeof v === 'number' ? v : parseFloat(String(v == null ? '' : v).replace(/[^0-9.\-]/g, ''));
    return isFinite(n) ? n : 0;
  }

  function standardTax(ti, lossBf) {
    if (!(ti > 0)) {
      return { tax: 0, lossUsed: 0, base: ti > 0 ? ti : 0 };
    }
    var maxUse = C.lossCap * ti;
    var lossUsed = Math.min(Math.max(0, lossBf || 0), maxUse);
    var base = ti - lossUsed;
    var tax = Math.max(0, base - C.threshold) * C.rate;
    return { tax: tax, lossUsed: lossUsed, base: base };
  }

  function compute(inp) {
    var entity = inp.entity || 'mainland';
    var revenue = Math.max(0, num(inp.revenue));
    var ti = num(inp.ti);
    var lossBf = Math.max(0, num(inp.lossBf));
    var interestCf = Math.max(0, num(inp.interestCf));
    var futureTi = Math.max(0, num(inp.futureTi));
    var nonQualRevenue = Math.max(0, num(inp.nonQualRevenue));
    var nonQualTi = num(inp.nonQualTi);
    var priorAbove = inp.priorAbove === 'yes' ? 'yes' : (inp.priorAbove === 'first' ? 'first' : 'no');
    var mne = !!inp.mne;
    var periodEnd = inp.periodEnd || '';
    var isQfzp = entity === 'fzqfzp';
    var isNatural = entity === 'natural';
    var naturalOutside = isNatural && revenue <= C.natCap;

    var checks = [
      {
        key: 'resident',
        ok: true,
        value: entity
      },
      {
        key: 'notQfzp',
        ok: !isQfzp
      },
      {
        key: 'revenue',
        ok: revenue <= C.sbrCap,
        value: revenue
      },
      {
        key: 'history',
        ok: priorAbove !== 'yes'
      },
      {
        key: 'period',
        ok: !!periodEnd && periodEnd <= C.sbrEnd
      },
      {
        key: 'notMne',
        ok: !mne
      }
    ];
    if (naturalOutside) {
      checks.push({ key: 'naturalScope', ok: false, value: revenue });
    }

    var sbrEligible = !naturalOutside && checks.every(function (c) { return c.ok; });
    var sbrBlockers = checks.filter(function (c) { return !c.ok; }).map(function (c) { return c.key; });

    var std = standardTax(ti, lossBf);
    var lossCreated = ti < 0 ? -ti : 0;
    var lossUsable = futureTi > 0 ? Math.min(lossCreated, C.lossCap * futureTi) : lossCreated;
    var lossValue = lossCreated > 0 ? lossUsable * C.rate : 0;
    var lossValueKnown = futureTi > 0;
    var interestValue = interestCf * C.rate;

    var sbrSaving = sbrEligible ? std.tax : 0;
    var headroom = C.sbrCap - revenue;

    var out = {
      entity: entity,
      revenue: revenue,
      ti: ti,
      std: std,
      sbrEligible: sbrEligible,
      sbrBlockers: sbrBlockers,
      checks: checks,
      sbrSaving: sbrSaving,
      lossCreated: lossCreated,
      lossValue: lossValue,
      lossValueKnown: lossValueKnown,
      interestCf: interestCf,
      interestValue: interestValue,
      headroom: headroom,
      naturalOutside: naturalOutside,
      qfzp: null,
      verdict: 'ineligible'
    };

    if (isQfzp) {
      var deMinLimit = Math.min(C.deMinPct * revenue, C.deMinCap);
      var deMinOk = nonQualRevenue <= deMinLimit + 1e-6;
      var qfzpTax = Math.max(0, nonQualTi) * C.rate;
      var sbrIfNotQfzp = revenue <= C.sbrCap && priorAbove !== 'yes' && !mne && !!periodEnd && periodEnd <= C.sbrEnd;
      var q = {
        deMinLimit: deMinLimit,
        deMinOk: deMinOk,
        nonQualRevenue: nonQualRevenue,
        qfzpTax: qfzpTax,
        nonQualTi: Math.max(0, nonQualTi),
        fiveQfzp: qfzpTax * 5,
        fiveStandard: std.tax * 5,
        sbrIfNotQfzp: sbrIfNotQfzp,
        excess: Math.max(0, nonQualRevenue - deMinLimit)
      };
      out.qfzp = q;
      if (deMinOk) {
        out.verdict = qfzpTax <= 0.5 ? 'qfzp-clean' : (qfzpTax >= std.tax - 0.5 ? 'qfzp-compare' : 'qfzp-stay');
      } else {
        out.verdict = sbrIfNotQfzp ? 'qfzp-lost-sbr' : 'qfzp-lost';
      }
      return out;
    }

    if (naturalOutside) {
      out.verdict = 'outside';
      return out;
    }
    if (!sbrEligible) {
      out.verdict = 'ineligible';
      return out;
    }
    if (sbrSaving > 0.5) {
      if (lossCreated > 0) {
        out.verdict = lossValue > sbrSaving ? 'avoid' : 'elect';
      } else if (interestCf > 0 && interestValue > sbrSaving && lossCreated === 0) {
        out.verdict = 'avoid-interest';
      } else {
        out.verdict = 'elect';
      }
      return out;
    }
    // SBR saves nothing in cash this period.
    if (lossCreated > 0 || interestCf > 0) {
      out.verdict = 'avoid';
      return out;
    }
    out.verdict = 'neutral';
    return out;
  }

  var STR = {
    en: {
      cur: 'AED ',
      yes: 'Yes', no: 'No', na: 'n/a',
      pillElect: 'Elect SBR — tax falls to 0',
      pillNeutral: 'Either way: no tax this period',
      pillAvoid: 'Do not elect SBR',
      pillIneligible: 'SBR not available',
      pillOutside: 'Outside corporate tax',
      pillQfzpClean: 'Stay a QFZP — 0% on qualifying income',
      pillQfzpStay: 'Stay a QFZP',
      pillQfzpCompare: 'Model electing out before you file',
      pillQfzpLost: 'De minimis breached — status lost for 5 periods',
      pillQfzpLostSbr: 'Status lost, but SBR can rescue the 5 periods',
      headlineSbr: 'Corporate tax with SBR',
      headlineStd: 'Corporate tax without SBR',
      headlineOutside: 'Corporate tax on this business income',
      headSubSbr: 'Taxable income treated as nil. The return is still filed.',
      headSubStd: '0% up to {threshold}, 9% above, after loss relief.',
      headSubOutside: 'Turnover of {revenue} is at or below the AED 1,000,000 natural-person threshold.',
      kpiSaving: 'SBR saves',
      kpiLoss: 'Loss at stake',
      kpiInterest: 'Interest at stake',
      kpiHeadroom: 'Revenue headroom',
      kpiQfzpTax: 'QFZP tax this period',
      kpiDeMin: 'De minimis limit',
      kpiFiveQfzp: 'QFZP tax, 5 periods',
      kpiFiveStd: 'Standard rates, 5 periods',
      tblLine: 'Line',
      tblSbr: 'With SBR',
      tblStd: 'Without SBR',
      tblTi: 'Taxable income',
      tblLoss: 'Loss relief used',
      tblBase: 'Taxable after relief',
      tblTax: 'Corporate tax',
      checksTitle: 'Six conditions, and why each one passes or fails',
      ck_resident: 'UAE resident person',
      ck_resident_ok: 'Mainland company, free zone company and an individual doing business in the UAE all qualify as resident persons.',
      ck_resident_no: 'Only resident persons can elect the relief.',
      ck_notQfzp: 'Not a Qualifying Free Zone Person',
      ck_notQfzp_ok: 'SBR is open to this entity type.',
      ck_notQfzp_no: 'A QFZP cannot elect SBR — it already pays 0% on qualifying income. To use SBR it must first leave the free zone regime under Article 19, which binds it for five tax periods.',
      ck_revenue: 'Revenue of AED 3,000,000 or less in this period',
      ck_revenue_ok: '{revenue} is inside the cap.',
      ck_revenue_no: '{revenue} is above AED 3,000,000. Revenue means gross income, not profit, and it includes one-off receipts such as proceeds from selling an asset.',
      ck_history: 'Revenue of AED 3,000,000 or less in every earlier period',
      ck_history_ok: 'No earlier period above the cap.',
      ck_history_no: 'A previous period went above AED 3,000,000. The test is one-way: once crossed, the relief is gone for every later period even if revenue falls back.',
      ck_period: 'Tax period ends on or before 31 December 2029',
      ck_period_ok: 'Inside the window set by Ministerial Decision 131 of 2026.',
      ck_period_no: 'The period ends after 31 December 2029, the last period the relief covers.',
      ck_notMne: 'Not a member of a large multinational group',
      ck_notMne_ok: 'Not a constituent company of an MNE group above AED 3.15 billion of consolidated revenue.',
      ck_notMne_no: 'A constituent company of an MNE group cannot elect SBR. Check whether the 15% domestic minimum top-up tax applies instead.',
      ck_naturalScope: 'Business turnover above AED 1,000,000',
      ck_naturalScope_ok: 'Turnover is above the natural-person threshold, so the income is within corporate tax.',
      ck_naturalScope_no: 'A natural person is within corporate tax on business income only where turnover exceeds AED 1,000,000 in a calendar year. Below that, there is no corporate tax to relieve and no registration for this activity.',
      trapTitle: 'The trap in this decision',
      trapLoss: 'Electing SBR in a loss year throws the loss away. A tax loss of {loss} would be worth up to {value} of tax later, at 9%, and electing gives nothing back this year because a loss year already pays no tax.',
      trapLossKnown: 'Electing SBR throws away this year\u2019s loss of {loss}. Used against the {future} of taxable income you expect next, that loss is worth about {value} at 9%. Electing saves nothing now.',
      trapInterest: 'Electing SBR also stops the net interest expenditure of that period being carried forward. The {interest} you would otherwise carry is worth up to {value} of tax.',
      trapRevenue: 'You are {gap} below the AED 3,000,000 line. One asset sale or one large invoice can take you over it permanently.',
      trapNone: 'No loss and no interest carry-forward is at stake, so electing is a clean decision.',
      trapNeutral: 'Your taxable income is already inside the 0% band, so SBR changes nothing in cash. Filing the standard return keeps your loss and interest carry-forwards usable.',
      trapIneligible: 'Standard rates apply: 0% on taxable income up to AED 375,000 and 9% above it, after loss relief.',
      trapOutside: 'No corporate tax registration or return is needed for this business income. If you also have other business turnover, test it separately.',
      nextTitle: 'What to do before you file',
      nextElect: 'Tick the SBR election in the corporate tax return for this period. The return is due within nine months of the period end.',
      nextAvoid: 'File the standard return and declare the loss or the interest carry-forward. You can still elect SBR in a later, profitable period.',
      nextNeutral: 'Either route produces the same tax. Keep the standard return while there are carry-forwards you may want to use.',
      nextIneligible: 'Compute the tax at the standard rates and keep the working papers that show why the relief was not available.',
      nextOutside: 'No action for corporate tax on this income. Keep the turnover records that support the AED 1,000,000 test.',
      qfzpTitle: 'Free zone: the de minimis test decides everything',
      qfzpIntro: 'As a QFZP you pay 0% on qualifying income and 9% on other taxable income, with no AED 375,000 band. The de minimis test is the condition that breaks most often.',
      qfzpBar: 'Non-qualifying revenue {nonQual} of a {limit} limit (lower of 5% of revenue and AED 5,000,000).',
      qfzpOk: 'Inside the limit. Status is kept for this period.',
      qfzpOver: 'Over the limit by {excess}. The company is not a QFZP from the beginning of this period and for the four that follow — no part-year split.',
      qfzpFive: 'Five-period exposure: {fiveQfzp} as a QFZP against {fiveStd} at the standard rates, if the same result repeats.',
      qfzpSbr: 'Once the status is gone the entity is no longer a QFZP, so it may elect SBR for those periods if revenue stays at or below AED 3,000,000 and no earlier period went above it. That would take the five-period bill to zero.',
      qfzpElectOut: 'A QFZP may also elect out under Article 19 — useful to reach SBR, loss relief or tax grouping. The election binds for five tax periods, so model all five before signing.',
      qfzpClean: 'All taxable income is qualifying income this period, so the bill is zero. Keep non-qualifying revenue inside the limit every year, keep the audit, and keep the substance in the zone.',
      qfzpNoBand: 'A QFZP gets no 0% band on its first AED 375,000: non-qualifying taxable income is taxed at 9% from the first dirham.',
      noteChecked: 'Rules checked 3 December 2026 against FTA and Ministry of Finance material. Estimates only — not tax advice.',
      lastPeriod: 'Last period: {end}'
    },
    ar: {
      cur: 'د.إ ',
      yes: 'نعم', no: 'لا', na: 'لا ينطبق',
      pillElect: 'اختر الإعفاء — الضريبة تصبح صفراً',
      pillNeutral: 'الحالتان سواء: لا ضريبة هذه الفترة',
      pillAvoid: 'لا تختر الإعفاء',
      pillIneligible: 'الإعفاء غير متاح',
      pillOutside: 'خارج نطاق ضريبة الشركات',
      pillQfzpClean: 'ابق شخصاً مؤهلاً — 0% على الدخل المؤهل',
      pillQfzpStay: 'ابق شخصاً مؤهلاً',
      pillQfzpCompare: 'احسب أثر الخروج قبل التقديم',
      pillQfzpLost: 'تجاوز الحد الأدنى — فقدان الصفة لخمس فترات',
      pillQfzpLostSbr: 'الصفة مفقودة، لكن الإعفاء قد ينقذ الفترات الخمس',
      headlineSbr: 'ضريبة الشركات مع الإعفاء',
      headlineStd: 'ضريبة الشركات بدون الإعفاء',
      headlineOutside: 'ضريبة الشركات على دخل هذا النشاط',
      headSubSbr: 'يُعد الدخل الخاضع للضريبة صفراً، مع الاستمرار في تقديم الإقرار.',
      headSubStd: '0% حتى {threshold} و9% على ما يزيد، بعد خصم الخسائر.',
      headSubOutside: 'إيرادات {revenue} لا تتجاوز حد المليون درهم للشخص الطبيعي.',
      kpiSaving: 'ما يوفره الإعفاء',
      kpiLoss: 'الخسارة المعرضة للفقد',
      kpiInterest: 'الفوائد المعرضة للفقد',
      kpiHeadroom: 'الهامش حتى سقف الإيرادات',
      kpiQfzpTax: 'ضريبة الشخص المؤهل هذه الفترة',
      kpiDeMin: 'حد الـ de minimis',
      kpiFiveQfzp: 'ضريبة الشخص المؤهل، 5 فترات',
      kpiFiveStd: 'الأسعار العادية، 5 فترات',
      tblLine: 'البند',
      tblSbr: 'مع الإعفاء',
      tblStd: 'بدون الإعفاء',
      tblTi: 'الدخل الخاضع للضريبة',
      tblLoss: 'الخسائر المستخدمة',
      tblBase: 'الوعاء بعد الخصم',
      tblTax: 'ضريبة الشركات',
      checksTitle: 'ستة شروط، ولماذا يتحقق كل منها أو لا يتحقق',
      ck_resident: 'شخص مقيم في الدولة',
      ck_resident_ok: 'الشركة في البر الرئيسي والشركة في المنطقة الحرة والفرد الذي يمارس نشاطاً في الدولة كلهم أشخاص مقيمون.',
      ck_resident_no: 'الإعفاء متاح للأشخاص المقيمين فقط.',
      ck_notQfzp: 'ليس شخصاً مؤهلاً في المنطقة الحرة',
      ck_notQfzp_ok: 'الإعفاء متاح لهذا النوع من الكيانات.',
      ck_notQfzp_no: 'الشخص المؤهل في المنطقة الحرة لا يختار الإعفاء لأنه يدفع 0% على الدخل المؤهل. للاستفادة منه يجب أولاً الخروج من نظام المنطقة الحرة بموجب المادة 19، وهذا يلزمه خمس فترات ضريبية.',
      ck_revenue: 'إيرادات لا تتجاوز 3,000,000 درهم في هذه الفترة',
      ck_revenue_ok: '{revenue} داخل السقف.',
      ck_revenue_no: '{revenue} يتجاوز 3,000,000 درهم. الإيرادات هي الدخل الإجمالي لا الربح، وتشمل المتحصلات غير المتكررة مثل حصيلة بيع أصل.',
      ck_history: 'إيرادات لا تتجاوز 3,000,000 درهم في كل فترة سابقة',
      ck_history_ok: 'لا توجد فترة سابقة تجاوزت السقف.',
      ck_history_no: 'تجاوزت إيرادات فترة سابقة 3,000,000 درهم. الاختبار في اتجاه واحد: بعد التجاوز يسقط الإعفاء في كل الفترات اللاحقة حتى لو انخفضت الإيرادات.',
      ck_period: 'الفترة الضريبية تنتهي في 31 ديسمبر 2029 أو قبله',
      ck_period_ok: 'داخل النافذة التي حددها القرار الوزاري رقم 131 لسنة 2026.',
      ck_period_no: 'الفترة تنتهي بعد 31 ديسمبر 2029، وهي آخر فترة يغطيها الإعفاء.',
      ck_notMne: 'ليس عضواً في مجموعة شركات متعددة الجنسيات كبيرة',
      ck_notMne_ok: 'ليس شركة مكونة في مجموعة تتجاوز إيراداتها الموحدة 3.15 مليار درهم.',
      ck_notMne_no: 'الشركة المكونة في مجموعة متعددة الجنسيات لا تختار الإعفاء. تحقق مما إذا كانت ضريبة الحد الأدنى المحلية 15% تنطبق بدلاً من ذلك.',
      ck_naturalScope: 'إيرادات النشاط تتجاوز 1,000,000 درهم',
      ck_naturalScope_ok: 'الإيرادات تتجاوز حد الشخص الطبيعي، فالدخل داخل نطاق ضريبة الشركات.',
      ck_naturalScope_no: 'الشخص الطبيعي يدخل في نطاق ضريبة الشركات على دخل النشاط فقط إذا تجاوزت إيراداته 1,000,000 درهم في السنة الميلادية. تحت ذلك لا ضريبة تُعفى ولا تسجيل مطلوب لهذا النشاط.',
      trapTitle: 'الفخ في هذا القرار',
      trapLoss: 'اختيار الإعفاء في سنة خسارة يهدر الخسارة. خسارة ضريبية قدرها {loss} تساوي لاحقاً ما يصل إلى {value} من الضريبة بنسبة 9%، ولا يعيد الإعفاء شيئاً هذه السنة لأن سنة الخسارة لا ضريبة فيها.',
      trapLossKnown: 'اختيار الإعفاء يهدر خسارة هذه السنة وقدرها {loss}. باستخدامها مقابل {future} من الدخل الخاضع للضريبة المتوقع، تساوي الخسارة نحو {value} بنسبة 9%، والإعفاء لا يوفر شيئاً الآن.',
      trapInterest: 'اختيار الإعفاء يمنع أيضاً ترحيل صافي مصروف الفوائد لتلك الفترة. مبلغ {interest} الذي كان سيُرحَّل يساوي ما يصل إلى {value} من الضريبة.',
      trapRevenue: 'أنت أقل من سقف 3,000,000 درهم بمقدار {gap}. عملية بيع أصل أو فاتورة كبيرة واحدة قد تتجاوز السقف بشكل دائم.',
      trapNone: 'لا خسارة ولا فوائد مرحّلة معرضة للفقد، فالاختيار قرار نظيف.',
      trapNeutral: 'دخلك الخاضع للضريبة داخل شريحة 0% أصلاً، فالإعفاء لا يغير شيئاً نقداً. تقديم الإقرار العادي يحفظ خسائرك وفوائدك المرحّلة.',
      trapIneligible: 'تُطبق الأسعار العادية: 0% حتى 375,000 درهم و9% على ما يزيد، بعد خصم الخسائر.',
      trapOutside: 'لا يلزم تسجيل أو إقرار ضريبة شركات لهذا الدخل. إذا كانت لديك إيرادات نشاط أخرى فاختبرها بشكل منفصل.',
      nextTitle: 'ما يجب فعله قبل التقديم',
      nextElect: 'ضع علامة اختيار الإعفاء في إقرار ضريبة الشركات لهذه الفترة. الإقرار مستحق خلال تسعة أشهر من نهاية الفترة.',
      nextAvoid: 'قدّم الإقرار العادي وأعلن الخسارة أو الفوائد المرحّلة. يمكنك اختيار الإعفاء في فترة لاحقة مربحة.',
      nextNeutral: 'الطريقان يعطيان الضريبة نفسها. أبقِ الإقرار العادي ما دامت لديك مبالغ مرحّلة تريد استخدامها.',
      nextIneligible: 'احسب الضريبة بالأسعار العادية واحفظ أوراق العمل التي تثبت سبب عدم توفر الإعفاء.',
      nextOutside: 'لا إجراء لضريبة الشركات على هذا الدخل. احفظ سجلات الإيرادات التي تثبت اختبار المليون درهم.',
      qfzpTitle: 'المنطقة الحرة: اختبار الحد الأدنى يحسم كل شيء',
      qfzpIntro: 'كشخص مؤهل في المنطقة الحرة تدفع 0% على الدخل المؤهل و9% على الدخل الخاضع للضريبة غير المؤهل، بدون شريحة 375,000 درهم. اختبار الـ de minimis هو الشرط الأكثر تعرضاً للانتهاك.',
      qfzpBar: 'الإيرادات غير المؤهلة {nonQual} من حد {limit} (الأقل بين 5% من الإيرادات و5,000,000 درهم).',
      qfzpOk: 'داخل الحد. تحتفظ بالصفة لهذه الفترة.',
      qfzpOver: 'تجاوز الحد بمقدار {excess}. الشركة ليست شخصاً مؤهلاً من بداية هذه الفترة ولأربع فترات تالية — دون تقسيم جزئي للسنة.',
      qfzpFive: 'التعرض لخمس فترات: {fiveQfzp} كشخص مؤهل مقابل {fiveStd} بالأسعار العادية، إذا تكررت النتيجة نفسها.',
      qfzpSbr: 'بعد فقدان الصفة لم يعد الكيان شخصاً مؤهلاً، فيمكنه اختيار الإعفاء لتلك الفترات إذا بقيت الإيرادات عند 3,000,000 درهم أو أقل ولم تتجاوزها فترة سابقة. بذلك تصبح فاتورة الفترات الخمس صفراً.',
      qfzpElectOut: 'يمكن للشخص المؤهل أيضاً الخروج بموجب المادة 19 — مفيد للوصول إلى الإعفاء أو خصم الخسائر أو التجميع الضريبي. الاختيار يلزم خمس فترات، فاحسب الفترات الخمس قبل التوقيع.',
      qfzpClean: 'كل الدخل الخاضع للضريبة مؤهل هذه الفترة، فالفاتورة صفر. أبقِ الإيرادات غير المؤهلة داخل الحد كل سنة، واحتفظ بالتدقيق وبالجوهر في المنطقة.',
      qfzpNoBand: 'الشخص المؤهل لا يحصل على شريحة 0% لأول 375,000 درهم: الدخل غير المؤهل يخضع لـ 9% من أول درهم.',
      noteChecked: 'تم التحقق من القواعد في 3 ديسمبر 2026 من مواد الهيئة الاتحادية للضرائب ووزارة المالية. تقديرات فقط وليست مشورة ضريبية.',
      lastPeriod: 'آخر فترة: {end}'
    }
  };

  function fmt(n, lang) {
    var v = Math.round((n + Number.EPSILON) * 100) / 100;
    var opts = { maximumFractionDigits: Math.abs(v) < 100 ? 2 : 0, minimumFractionDigits: 0 };
    try {
      return new Intl.NumberFormat(lang === 'ar' ? 'ar-AE-u-nu-latn' : 'en-AE', opts).format(v);
    } catch (e) {
      return String(v);
    }
  }

  function tpl(s, map) {
    return s.replace(/\{(\w+)\}/g, function (m, k) {
      return map[k] != null ? map[k] : m;
    });
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { compute: compute, standardTax: standardTax, C: C };
  }
  root.GhafCalc = { compute: compute, standardTax: standardTax, C: C, fmt: fmt, STR: STR };
})(typeof window !== 'undefined' ? window : this);
