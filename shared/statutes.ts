import type {
  ClauseRule,
  ContractAST,
  JurisdictionId,
  LedgerItem,
  StatutoryOverrideEvent,
  StatutoryRule,
} from './schema.ts';

export interface JurisdictionMeta {
  id: JurisdictionId;
  label: string;
  shortLabel: string;
  summary: string;
}

export const JURISDICTIONS: JurisdictionMeta[] = [
  {
    id: 'none',
    label: 'None (Contract Only)',
    shortLabel: 'Contract Only',
    summary: 'Raw contractual math with no statutory overrides applied.',
  },
  {
    id: 'california',
    label: 'California (Cal. Civ. Code / B&P)',
    shortLabel: 'California',
    summary: 'Strict security deposit forfeiture protections, liquidated penalty limits, and auto-renewal notice rules.',
  },
  {
    id: 'new_york',
    label: 'New York (NY GOL / Freelance Act)',
    shortLabel: 'New York',
    summary: 'NY GOL § 7-108 deposit return protection, NY Freelance Act non-payment shield, and GOL § 5-903.',
  },
  {
    id: 'eu_consumer',
    label: 'EU Consumer Directive (93/13/EEC)',
    shortLabel: 'EU Consumer',
    summary: 'Voids disproportionate penalty cliffs, silent auto-renewal locks, and total coverage forfeitures.',
  },
  {
    id: 'india_contract_act',
    label: 'Indian Contract Act (1872)',
    shortLabel: 'India (1872)',
    summary: 'Section 74 penalty cap (reasonable compensation only), Section 27 restraint voiding, Section 67 reciprocity.',
  },
];

export const STATUTORY_RULES: StatutoryRule[] = [
  // California
  {
    id: 'ca_civ_1950_5',
    jurisdiction: 'california',
    citation: 'Cal. Civ. Code § 1950.5 & § 1671',
    title: 'Security Deposit Forfeiture & Liquidated Penalty Limit',
    description:
      'Blanket deposit forfeiture for notice timing is void; landlord may only deduct actual unpaid rent/damage, and early-exit liquidated damages are capped at 1x monthly rent.',
    appliesToCategories: ['lease', 'custom'],
    ruleKind: 'deposit_forfeiture_void',
  },
  {
    id: 'ca_civ_1671_penalty',
    jurisdiction: 'california',
    citation: 'Cal. Civ. Code § 1671(b)',
    title: 'Disproportionate Liquidated Damages Cap',
    description:
      'Punitive termination or holdover multipliers exceeding 1x base rent/value without actual mitigation are unenforceable.',
    appliesToCategories: ['lease', 'saas', 'custom'],
    ruleKind: 'penalty_cap_1x',
  },
  {
    id: 'ca_bp_17602',
    jurisdiction: 'california',
    citation: 'Cal. Bus. & Prof. Code § 17602',
    title: 'Automatic Renewal Affirmation & Cancellation Shield',
    description:
      'Silent 90-day auto-renewal lock-ins with steep price uplifts are unenforceable beyond a 30-day notice window.',
    appliesToCategories: ['saas', 'custom'],
    ruleKind: 'auto_renew_30d_cap',
  },
  {
    id: 'ca_ins_forfeit',
    jurisdiction: 'california',
    citation: 'Cal. Ins. Code § 554 & Notice-Prejudice Rule',
    title: 'Notice-Prejudice Coverage Forfeiture Shield',
    description:
      'Insurer cannot void 100% of coverage for administrative reporting or address-update delays without proving substantial prejudice.',
    appliesToCategories: ['insurance'],
    ruleKind: 'coverage_cliff_void',
  },

  // New York
  {
    id: 'ny_gol_7_108',
    jurisdiction: 'new_york',
    citation: 'NY Gen. Oblig. Law § 7-108',
    title: 'Mandatory 14-Day Deposit Return & Anti-Forfeiture',
    description:
      'Automatic security deposit forfeiture clauses are void; landlord must return deposit within 14 days unless itemized physical damage is proven.',
    appliesToCategories: ['lease', 'custom'],
    ruleKind: 'deposit_forfeiture_void',
  },
  {
    id: 'ny_fifa_191d',
    jurisdiction: 'new_york',
    citation: 'NY Labor Law § 191-d (Freelance Isn’t Free)',
    title: 'Unpaid Freelance IP & Retaliation Protection',
    description:
      'Contractor cannot be forced to forfeit IP or face breach penalties for suspending work when client is >30 days past due.',
    appliesToCategories: ['freelance', 'custom'],
    ruleKind: 'unpaid_ip_void',
  },
  {
    id: 'ny_suspension',
    jurisdiction: 'new_york',
    citation: 'NY Labor Law § 191-d(4)',
    title: 'Right to Suspend During Non-Payment',
    description:
      'No-suspension penalty clauses triggered during client payment default are void as retaliatory.',
    appliesToCategories: ['freelance'],
    ruleKind: 'suspension_right_protected',
  },
  {
    id: 'ny_gol_5_903',
    jurisdiction: 'new_york',
    citation: 'NY Gen. Oblig. Law § 5-903',
    title: 'Service Contract Auto-Renewal Notice Gate',
    description:
      'Automatic renewal provisions require affirmative reminder notice 15-30 days prior to deadline; silent 90-day locks are void.',
    appliesToCategories: ['saas'],
    ruleKind: 'auto_renew_30d_cap',
  },

  // EU Consumer
  {
    id: 'eu_uctd_93_13_penalty',
    jurisdiction: 'eu_consumer',
    citation: 'EU Directive 93/13/EEC Annex 1(e)',
    title: 'Disproportionately High Compensation Void',
    description:
      'Terms requiring consumers or SMBs to pay disproportionately high sums (>1x unit) in compensation on termination are unfair and void.',
    appliesToCategories: ['lease', 'saas', 'freelance', 'custom'],
    ruleKind: 'penalty_cap_1x',
  },
  {
    id: 'eu_uctd_deposit',
    jurisdiction: 'eu_consumer',
    citation: 'EU Directive 93/13/EEC Annex 1(d)',
    title: 'Unilateral Deposit Retention Void',
    description:
      'Permitting supplier/landlord to retain sums paid without equivalent obligation is void.',
    appliesToCategories: ['lease', 'custom'],
    ruleKind: 'deposit_forfeiture_void',
  },
  {
    id: 'eu_uctd_renew',
    jurisdiction: 'eu_consumer',
    citation: 'EU Directive 93/13/EEC Annex 1(h)',
    title: 'Unreasonably Early Renewal Notice Void',
    description:
      'Automatically extending fixed-duration contracts where deadline for notice is unreasonably early (>30 days) is unfair and non-binding.',
    appliesToCategories: ['saas', 'lease', 'custom'],
    ruleKind: 'auto_renew_30d_cap',
  },
  {
    id: 'eu_uctd_coverage',
    jurisdiction: 'eu_consumer',
    citation: 'EU Directive 93/13/EEC Art. 3(1)',
    title: 'Significant Imbalance Coverage Cliff Void',
    description:
      'Total forfeiture of insurance benefits for minor incidental triggers creates a significant imbalance and is unenforceable.',
    appliesToCategories: ['insurance'],
    ruleKind: 'coverage_cliff_void',
  },

  // Indian Contract Act (1872)
  {
    id: 'ica_sec_74',
    jurisdiction: 'india_contract_act',
    citation: 'Indian Contract Act, 1872 § 74',
    title: 'Penalty vs. Reasonable Compensation Cap',
    description:
      'Under Section 74, stipulations by way of penalty (extravagant break fees / holdover multipliers) are unenforceable beyond reasonable actual loss (capped at 50% of contractual penalty).',
    appliesToCategories: ['lease', 'freelance', 'saas', 'insurance', 'custom'],
    ruleKind: 'penalty_cap_1x',
  },
  {
    id: 'ica_sec_74_deposit',
    jurisdiction: 'india_contract_act',
    citation: 'Indian Contract Act, 1872 § 74 (Earnest/Deposit)',
    title: 'Unconscionable Deposit Forfeiture Void',
    description:
      'Forfeiture of full security deposit without proof of commensurate loss is struck down under Section 74.',
    appliesToCategories: ['lease', 'custom'],
    ruleKind: 'deposit_forfeiture_void',
  },
  {
    id: 'ica_sec_27_67',
    jurisdiction: 'india_contract_act',
    citation: 'Indian Contract Act, 1872 §§ 27 & 67',
    title: 'Reciprocal Promise & Restraint Protection',
    description:
      'Under § 67, a party prevented by counterparty non-payment cannot be penalized for suspending reciprocal performance.',
    appliesToCategories: ['freelance', 'custom'],
    ruleKind: 'suspension_right_protected',
  },
  {
    id: 'ica_sec_27_ip',
    jurisdiction: 'india_contract_act',
    citation: 'Indian Contract Act, 1872 §§ 54 & 67',
    title: 'Unpaid Deliverable Assignment Shield',
    description:
      'Reciprocal obligations restrict uncompensated forfeiture of deliverables when payment promise is in default.',
    appliesToCategories: ['freelance'],
    ruleKind: 'unpaid_ip_void',
  },
];

export function applyStatutoryOverrides(
  contract: ContractAST,
  ledger: LedgerItem[],
  clauses: ClauseRule[],
  jurisdiction: JurisdictionId,
  inputs: Record<string, number | boolean | string>,
): {
  ledger: LedgerItem[];
  statutoryOverrides: StatutoryOverrideEvent[];
  enforceableDelta: number;
} {
  if (jurisdiction === 'none') {
    return { ledger, statutoryOverrides: [], enforceableDelta: 0 };
  }

  const applicableRules = STATUTORY_RULES.filter(
    (r) => r.jurisdiction === jurisdiction && r.appliesToCategories.includes(contract.category),
  );
  if (applicableRules.length === 0) {
    return { ledger, statutoryOverrides: [], enforceableDelta: 0 };
  }

  const clauseById = new Map(clauses.map((c) => [c.id, c]));
  const statutoryOverrides: StatutoryOverrideEvent[] = [];
  let enforceableDelta = 0;

  const updatedLedger = ledger.map((item) => {
    const clause = clauseById.get(item.clauseId);
    if (!clause) return item;
    const tags = new Set(clause.tags ?? []);

    let matchedRule: StatutoryRule | undefined;
    let enforceableAmount = item.amount;

    // 1. Deposit forfeiture void
    if (
      item.direction === 'forfeiture' &&
      tags.has('forfeits_deposit') &&
      applicableRules.some((r) => r.ruleKind === 'deposit_forfeiture_void')
    ) {
      matchedRule = applicableRules.find((r) => r.ruleKind === 'deposit_forfeiture_void');
      enforceableAmount = 0;
    }
    // 2. Unpaid IP capture void
    else if (
      item.direction === 'forfeiture' &&
      tags.has('ip_transfer_unpaid') &&
      applicableRules.some((r) => r.ruleKind === 'unpaid_ip_void')
    ) {
      matchedRule = applicableRules.find((r) => r.ruleKind === 'unpaid_ip_void');
      enforceableAmount = 0;
    }
    // 3. Suspension breach penalty void
    else if (
      (item.direction === 'penalty' || item.direction === 'forfeiture') &&
      tags.has('blocks_suspension') &&
      applicableRules.some((r) => r.ruleKind === 'suspension_right_protected')
    ) {
      matchedRule = applicableRules.find((r) => r.ruleKind === 'suspension_right_protected');
      enforceableAmount = 0;
    }
    // 4. Coverage forfeiture cliff void (100% denial -> 20% proportional deductible/admin cap or 0)
    else if (
      item.direction === 'forfeiture' &&
      tags.has('voids_coverage') &&
      applicableRules.some((r) => r.ruleKind === 'coverage_cliff_void')
    ) {
      matchedRule = applicableRules.find((r) => r.ruleKind === 'coverage_cliff_void');
      enforceableAmount = Math.round(item.amount * 0.1 * 100) / 100;
    }
    // 5. Auto-renewal lock cap when notice >= 30 days
    else if (
      tags.has('auto_renews') &&
      applicableRules.some((r) => r.ruleKind === 'auto_renew_30d_cap')
    ) {
      const noticeDays = Number(inputs['cancelNoticeDays'] ?? inputs['noticeDaysGiven'] ?? 0);
      if (noticeDays >= 30) {
        matchedRule = applicableRules.find((r) => r.ruleKind === 'auto_renew_30d_cap');
        enforceableAmount = 0;
      } else {
        matchedRule = applicableRules.find((r) => r.ruleKind === 'auto_renew_30d_cap');
        // Strip the punitive uplift above 1.0x
        const baseAcv = Number(inputs['annualContractValue'] ?? inputs['contractBaseAmount'] ?? item.amount);
        enforceableAmount = Math.min(item.amount, baseAcv);
      }
    }
    // 6. Disproportionate penalty cap
    else if (
      item.direction === 'penalty' &&
      tags.has('imposes_penalty') &&
      applicableRules.some((r) => r.ruleKind === 'penalty_cap_1x')
    ) {
      matchedRule = applicableRules.find((r) => r.ruleKind === 'penalty_cap_1x');
      if (jurisdiction === 'india_contract_act') {
        enforceableAmount = Math.round(item.amount * 0.5 * 100) / 100;
      } else {
        const unitBase = Number(
          inputs['monthlyRent'] ?? inputs['contractBaseAmount'] ?? inputs['invoiceAmount'] ?? item.amount,
        );
        enforceableAmount = Math.min(item.amount, unitBase);
      }
    }

    if (matchedRule && enforceableAmount < item.amount) {
      const savings = Math.round((item.amount - enforceableAmount) * 100) / 100;
      enforceableDelta -= savings;
      const override: StatutoryOverrideEvent = {
        statuteId: matchedRule.id,
        jurisdiction,
        citation: matchedRule.citation,
        title: matchedRule.title,
        clauseRef: item.clauseRef,
        originalAmount: item.amount,
        enforceableAmount,
        reason: matchedRule.description,
      };
      statutoryOverrides.push(override);
      return {
        ...item,
        statutoryOverride: override,
      };
    }

    return item;
  });

  return {
    ledger: updatedLedger,
    statutoryOverrides,
    enforceableDelta: Math.round(enforceableDelta * 100) / 100,
  };
}
