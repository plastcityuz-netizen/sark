/**
 * The nine dashboard cards: turns the figures of `dashboard()` into card models.
 *
 * Every number comes from the ledger through `dashboard()`; this module only
 * derives the comparison, the status and the wording. Status rules are plain
 * thresholds on real figures, so a card can never show "Yaxshi" without data
 * behind it.
 */
import type { DashboardData } from '@/lib/services/analytics';
import { growth } from '@/lib/core/money';

export type CardStatus = 'good' | 'stable' | 'attention';

export interface MetricCard {
  id: 'revenue' | 'expenses' | 'grossProfit' | 'netProfit' | 'cash' | 'receivable' | 'payable' | 'inventory' | 'tax';
  label: string;
  /** lucide-react icon name. */
  icon: string;
  /** Accent colour of the icon and the line. */
  color: string;
  /** `flow` sums up to the value; `balance` is the level at the end of each bucket. */
  kind: 'flow' | 'balance';
  value: number;
  prev: number;
  /** True when a rise is bad news (costs, debts, tax). */
  invert: boolean;
  status: CardStatus;
  /** Why the card has this status. */
  reason: string;
  /** What the figure is and how it is computed. */
  explanation: string;
  series: Array<{ label: string; range: string; value: number }>;
  /** Page that owns the figure. */
  href: string;
}

export const STATUS_LABELS: Record<CardStatus, string> = {
  good: 'Yaxshi',
  stable: 'Barqaror',
  attention: 'E’tibor',
};

const d = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;

/** Percent with a dot decimal, as on the reference cards: 5.1% */
export function pctDot(n: number): string {
  return `${Math.abs(n).toFixed(1)}%`;
}

/** 01.08–23.08 (the year is added only when the range crosses a year). */
export function shortRange(from: string, to: string): string {
  const short = (s: string) => `${s.slice(8, 10)}.${s.slice(5, 7)}`;
  return from.slice(0, 4) === to.slice(0, 4) ? `${short(from)}–${short(to)}` : `${d(from)}–${d(to)}`;
}

function shortMoney(n: number): string {
  const abs = Math.abs(n);
  const sign = n < 0 ? '−' : '';
  if (abs >= 1e9) return `${sign}${(abs / 1e9).toFixed(abs >= 1e10 ? 1 : 2).replace('.', ',')} mlrd so‘m`;
  if (abs >= 1e6) return `${sign}${(abs / 1e6).toFixed(abs >= 1e8 ? 0 : 1).replace('.', ',')} mln so‘m`;
  if (abs >= 1e4) return `${sign}${(abs / 1e3).toFixed(0)} ming so‘m`;
  return `${sign}${Math.round(abs).toLocaleString('ru-RU')} so‘m`;
}

export function buildMetricCards(data: DashboardData): MetricCard[] {
  const k = data.kpis;
  const p = data.prevKpis;
  const buckets = data.spark.buckets;
  const series = (values: number[]) => buckets.map((b, i) => ({ label: b.label, range: b.from === b.to ? d(b.from) : `${d(b.from)} – ${d(b.to)}`, value: values[i] ?? 0 }));
  const cashTotal = k.cash + k.bank;
  const due30 = data.upcomingPayments.reduce((a, r) => a + r.amount, 0);

  /* ── Tushum ── */
  const revenueChange = growth(k.revenue, p.revenue);
  let revenueStatus: CardStatus = 'stable';
  let revenueReason = 'Davrda tushum yo‘q';
  if (k.revenue === 0 && p.revenue === 0) {
    revenueStatus = 'stable';
  } else if (revenueChange === null) {
    revenueStatus = k.revenue > 0 ? 'good' : 'stable';
    revenueReason = k.revenue > 0 ? 'Oldingi davrda tushum bo‘lmagan' : 'Davrda tushum yo‘q';
  } else if (revenueChange >= 5) {
    revenueStatus = 'good';
    revenueReason = `Oldingi davrga nisbatan ${pctDot(revenueChange)} o‘sish`;
  } else if (revenueChange > -5) {
    revenueStatus = 'stable';
    revenueReason = `Oldingi davr bilan deyarli bir xil (${pctDot(revenueChange)})`;
  } else if (revenueChange > -20) {
    revenueStatus = 'attention';
    revenueReason = `Oldingi davrga nisbatan ${pctDot(revenueChange)} pasayish`;
  } else {
    revenueStatus = 'attention';
    revenueReason = `Tushum ${pctDot(revenueChange)} ga tushib ketdi`;
  }

  /* ── Xarajatlar (past bo‘lgani yaxshi) ── */
  const expensesChange = growth(k.expenses, p.expenses);
  let expensesStatus: CardStatus = 'stable';
  let expensesReason = 'Davrda xarajat yo‘q';
  if (k.expenses === 0 && p.expenses === 0) {
    expensesStatus = 'stable';
  } else if (expensesChange === null) {
    expensesStatus = k.expenses > 0 ? 'attention' : 'stable';
    expensesReason = k.expenses > 0 ? 'Oldingi davrda xarajat bo‘lmagan' : 'Davrda xarajat yo‘q';
  } else if (expensesChange <= -5) {
    expensesStatus = 'good';
    expensesReason = `Xarajatlar ${pctDot(expensesChange)} ga kamaydi`;
  } else if (expensesChange < 5) {
    expensesStatus = 'stable';
    expensesReason = `Xarajatlar deyarli o‘zgarmadi (${pctDot(expensesChange)})`;
  } else if (expensesChange < 20) {
    expensesStatus = 'attention';
    expensesReason = `Xarajatlar ${pctDot(expensesChange)} ga oshdi`;
  } else {
    expensesStatus = 'attention';
    expensesReason = `Xarajatlar ${pctDot(expensesChange)} ga oshdi`;
  }

  /* ── Yalpi foyda ── */
  const grossMargin = k.revenue > 0 ? (k.grossProfit / k.revenue) * 100 : 0;
  let grossStatus: CardStatus = 'stable';
  let grossReason = 'Tushum yo‘q — yalpi foyda hisoblanmaydi';
  if (k.revenue > 0) {
    if (grossMargin >= 20) {
      grossStatus = 'good';
      grossReason = `Yalpi marja ${grossMargin.toFixed(1)}%`;
    } else if (grossMargin >= 10) {
      grossStatus = 'stable';
      grossReason = `Yalpi marja ${grossMargin.toFixed(1)}%`;
    } else if (k.grossProfit >= 0) {
      grossStatus = 'attention';
      grossReason = `Yalpi marja past: ${grossMargin.toFixed(1)}%`;
    } else {
      grossStatus = 'attention';
      grossReason = `Yalpi zarar: marja ${grossMargin.toFixed(1)}%`;
    }
  }

  /* ── Sof foyda ── */
  const netMargin = k.revenue > 0 ? (k.netProfit / k.revenue) * 100 : 0;
  let netStatus: CardStatus = 'stable';
  let netReason = 'Davrda operatsiyalar yo‘q';
  if (k.revenue > 0 || k.netProfit !== 0) {
    if (netMargin >= 10) {
      netStatus = 'good';
      netReason = `Sof marja ${netMargin.toFixed(1)}%`;
    } else if (k.netProfit >= 0) {
      netStatus = 'stable';
      netReason = `Sof marja ${netMargin.toFixed(1)}%`;
    } else if (netMargin >= -10) {
      netStatus = 'attention';
      netReason = `Sof zarar: ${shortMoney(k.netProfit)}`;
    } else {
      netStatus = 'attention';
      netReason = `Katta zarar: marja ${netMargin.toFixed(1)}%`;
    }
  }

  /* ── Pul qoldig‘i ── */
  let cashStatus: CardStatus = 'good';
  let cashReason = 'Yaqin 30 kundagi to‘lovlar qoplanadi';
  if (cashTotal < 0) {
    cashStatus = 'attention';
    cashReason = 'Pul qoldig‘i manfiy';
  } else if (cashTotal === 0) {
    cashStatus = 'attention';
    cashReason = 'Kassa va bank hisoblari bo‘sh';
  } else if (due30 > 0 && cashTotal < due30) {
    cashStatus = 'attention';
    cashReason = `Yaqin 30 kundagi to‘lovlar (${shortMoney(due30)}) qoldiqdan ko‘p`;
  } else if (due30 > 0 && cashTotal < due30 * 1.5) {
    cashStatus = 'stable';
    cashReason = 'To‘lovlar qoplanadi, lekin zaxira oz';
  }

  /* ── Debitorlik ── */
  const overdueShare = k.receivable > 0 ? data.overdueInvoices.total / k.receivable : 0;
  let arStatus: CardStatus = 'stable';
  let arReason = 'Debitorlik yo‘q';
  if (k.receivable > 0) {
    const overdueText = `${data.overdueInvoices.count} ta hisob-faktura muddati o‘tgan (${pctDot(overdueShare * 100)})`;
    if (overdueShare === 0) {
      arStatus = 'good';
      arReason = 'Muddati o‘tgan qarz yo‘q';
    } else if (overdueShare <= 0.25) {
      arStatus = 'stable';
      arReason = overdueText;
    } else if (overdueShare <= 0.5) {
      arStatus = 'attention';
      arReason = overdueText;
    } else {
      arStatus = 'attention';
      arReason = overdueText;
    }
  }

  /* ── Kreditorlik ── */
  const payableCover = k.payable > 0 ? cashTotal / k.payable : 0;
  let apStatus: CardStatus = 'stable';
  let apReason = 'Kreditorlik yo‘q';
  if (k.payable > 0) {
    if (payableCover >= 1.5) {
      apStatus = 'good';
      apReason = 'Pul qoldig‘i qarzni to‘liq qoplaydi';
    } else if (payableCover >= 1) {
      apStatus = 'stable';
      apReason = 'Pul qoldig‘i qarzni qoplaydi, zaxira oz';
    } else if (payableCover >= 0.5) {
      apStatus = 'attention';
      apReason = 'Pul qoldig‘i qarzning yarmini qoplaydi';
    } else {
      apStatus = 'attention';
      apReason = 'Pul qoldig‘i qarzni qoplamaydi';
    }
  }

  /* ── Zaxira qiymati ── */
  const lowCount = data.lowStockCount;
  let invStatus: CardStatus = 'stable';
  let invReason = 'Omborda kuzatiladigan mahsulot yo‘q';
  if (k.inventory <= 0) {
    invStatus = lowCount > 0 || data.stockSkuCount > 0 ? 'attention' : 'stable';
    invReason = invStatus === 'attention' ? 'Ombor bo‘sh' : 'Omborda kuzatiladigan mahsulot yo‘q';
  } else {
    const lowText = `${lowCount} ta mahsulot minimal qoldiqdan kam (${pctDot(data.lowStockShare * 100)})`;
    if (lowCount === 0) {
      invStatus = 'good';
      invReason = 'Kam qoldiqli mahsulot yo‘q';
    } else if (data.lowStockShare <= 0.1) {
      invStatus = 'stable';
      invReason = lowText;
    } else if (data.lowStockShare <= 0.25) {
      invStatus = 'attention';
      invReason = lowText;
    } else {
      invStatus = 'attention';
      invReason = lowText;
    }
  }

  /* ── Soliq majburiyati ── */
  const taxCover = k.tax > 0 ? cashTotal / k.tax : 0;
  let taxStatus: CardStatus = 'good';
  let taxReason = 'Joriy soliq qarzi yo‘q';
  if (data.taxOverdue.count > 0) {
    taxStatus = 'attention';
    taxReason = `${data.taxOverdue.count} ta soliq davri muddati o‘tgan (${shortMoney(data.taxOverdue.total)})`;
  } else if (k.tax > 0) {
    if (taxCover >= 4) {
      taxStatus = 'good';
      taxReason = 'Pul qoldig‘i soliqdan 4 barobar ko‘p';
    } else if (taxCover >= 2) {
      taxStatus = 'stable';
      taxReason = 'Pul qoldig‘i soliqni qoplaydi';
    } else if (taxCover >= 1) {
      taxStatus = 'attention';
      taxReason = 'Pul qoldig‘i soliqni zo‘rg‘a qoplaydi';
    } else {
      taxStatus = 'attention';
      taxReason = 'Pul qoldig‘i soliq qarzidan kam';
    }
  }

  return [
    {
      id: 'revenue', label: 'Tushum', icon: 'TrendingUp', color: '#8B5CF6', kind: 'flow',
      value: k.revenue, prev: p.revenue, invert: false,
      status: revenueStatus, reason: revenueReason,
      explanation: 'Davr ichidagi sotuv, boshqa operatsion va moliyaviy daromadlar yig‘indisi (QQS siz). Buxgalteriya yozuvlaridan hisoblanadi.',
      series: series(data.spark.revenue), href: '/analytics',
    },
    {
      id: 'expenses', label: 'Xarajatlar', icon: 'TrendingDown', color: '#F0524F', kind: 'flow',
      value: k.expenses, prev: p.expenses, invert: true,
      status: expensesStatus, reason: expensesReason,
      explanation: 'Sotilgan mahsulot tannarxi, operatsion va moliyaviy xarajatlar hamda foyda solig‘i yig‘indisi.',
      series: series(data.spark.expenses), href: '/analytics',
    },
    {
      id: 'grossProfit', label: 'Yalpi foyda', icon: 'Percent', color: '#22D3EE', kind: 'flow',
      value: k.grossProfit, prev: p.grossProfit, invert: false,
      status: grossStatus, reason: grossReason,
      explanation: 'Sotuvdan tushum minus sotilgan mahsulot tannarxi. Yalpi marja — yalpi foydaning tushumga ulushi.',
      series: series(data.spark.grossProfit), href: '/reports?report=pnl',
    },
    {
      id: 'netProfit', label: 'Sof foyda', icon: 'CircleDollarSign', color: '#25C78A', kind: 'flow',
      value: k.netProfit, prev: p.netProfit, invert: false,
      status: netStatus, reason: netReason,
      explanation: 'Barcha daromadlar minus barcha xarajatlar, shu jumladan foyda solig‘i.',
      series: series(data.spark.netProfit), href: '/reports?report=pnl',
    },
    {
      id: 'cash', label: 'Pul qoldig‘i', icon: 'Wallet', color: '#3B82F6', kind: 'balance',
      value: cashTotal, prev: p.cash + p.bank, invert: false,
      status: cashStatus, reason: cashReason,
      explanation: `Kassa va bank hisoblaridagi qoldiq davr oxirida. Kassa ${shortMoney(k.cash)} · bank ${shortMoney(k.bank)}.`,
      series: series(data.spark.cash), href: '/payments?tab=accounts',
    },
    {
      id: 'receivable', label: 'Debitorlik', icon: 'HandCoins', color: '#F5B83D', kind: 'balance',
      value: k.receivable, prev: p.receivable, invert: true,
      status: arStatus, reason: arReason,
      explanation: 'Mijozlar to‘lamagan hisob-fakturalar summasi (davr oxirida). Muddati o‘tgan qarz ulushi holatni belgilaydi.',
      series: series(data.spark.receivable), href: '/invoices?type=sales',
    },
    {
      id: 'payable', label: 'Kreditorlik', icon: 'CreditCard', color: '#A78BFA', kind: 'balance',
      value: k.payable, prev: p.payable, invert: true,
      status: apStatus, reason: apReason,
      explanation: 'Ta’minotchilarga to‘lanmagan hisob-fakturalar summasi (davr oxirida). Pul qoldig‘i bilan solishtiriladi.',
      series: series(data.spark.payable), href: '/invoices?type=purchase',
    },
    {
      id: 'inventory', label: 'Zaxira qiymati', icon: 'Package', color: '#A3E635', kind: 'balance',
      value: k.inventory, prev: p.inventory, invert: true,
      status: invStatus, reason: invReason,
      explanation: 'Ombordagi xomashyo, tugallanmagan ishlab chiqarish va tayyor mahsulot tannarxi (davr oxirida).',
      series: series(data.spark.inventory), href: '/inventory',
    },
    {
      id: 'tax', label: 'Soliq majburiyati', icon: 'Landmark', color: '#F472B6', kind: 'balance',
      value: k.tax, prev: p.tax, invert: true,
      status: taxStatus, reason: taxReason,
      explanation: 'Soliq hisoblaridagi to‘lanmagan qoldiq: QQS, foyda solig‘i, JShDS, ijtimoiy va boshqa soliqlar.',
      series: series(data.spark.tax), href: '/taxes',
    },
  ];
}
