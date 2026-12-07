import type {
  ProvenanceRecord,
  SchoolCommunityRatingSummary,
  SchoolFieldSources,
  SchoolPublicMedia,
} from '@study-abroad/shared';
import type { SchoolRanking } from '@/lib/utils/ranking';
import type { SchoolTestingPolicy } from '@study-abroad/shared';

export interface SchoolDetail {
  id: string;
  name: string;
  nameZh?: string;
  country: string;
  state?: string;
  city?: string;
  website?: string;
  usNewsRank?: number;
  qsRank?: number;
  rankings?: SchoolRanking[];
  media?: SchoolPublicMedia;
  acceptanceRate?: number;
  tuition?: number;
  avgSalary?: number;
  totalEnrollment?: number;
  satAvg?: number;
  sat25?: number;
  sat75?: number;
  satMath25?: number;
  satMath75?: number;
  satReading25?: number;
  satReading75?: number;
  actAvg?: number;
  act25?: number;
  act75?: number;
  studentCount?: number;
  graduationRate?: number;
  isPrivate?: boolean;
  logoUrl?: string;
  scorecardId?: string;
  ipedsId?: string;
  nicheSafetyGrade?: string;
  nicheLifeGrade?: string;
  nicheFoodGrade?: string;
  nicheOverallGrade?: string;

  // Retention & Academics
  retentionRate?: number | string;
  retentionRateUnit?: 'percent';
  studentFacultyRatio?: number;

  // Financial Aid
  percentNeedMet?: number;
  averageAidPackage?: number;
  averageNetPrice?: number;
  roomAndBoard?: number;
  mealPlanCost?: number;

  // Application Info
  applicationFee?: number;
  feeWaiverAvailable?: boolean;
  acceptsCommonApp?: boolean;
  acceptsCoalition?: boolean;
  testingPolicy?: SchoolTestingPolicy;
  testOptional?: boolean;
  hasEarlyDecision?: boolean;

  // International
  needBlindInternational?: boolean | null;
  intlStudentPct?: number;
  intlAcceptanceRate?: number;

  // Post-Graduation
  salary6YrPostGrad?: number;
  loanDefaultRate?: number;
  monthlyLoanPayment?: number;

  // Campus Life
  countriesRepresented?: number;
  studentOrgsCount?: number;
  housingAvailable?: boolean;
  housingRequiredYears?: number;
  percentLivingOnCampus?: number;
  campusSafetyServices?: string[];
  campusLifeSummary?: Record<string, unknown>;

  description?: string;
  descriptionZh?: string;
  metadata?: {
    deadlines?: Record<string, string>;
    applicationType?: string;
    essayCount?: number;
    applicationCycle?: string;
    requirements?: {
      satRange?: string;
      actRange?: string;
      toeflMin?: number;
      ieltsMin?: number;
      applicationFee?: number;
    };
    essayPrompts?: Array<{ id: number; prompt: string; year: number }>;
    provenance?: ProvenanceRecord;
  };
  fieldSources?: SchoolFieldSources;
  communityRatingSummary?: SchoolCommunityRatingSummary;
  deadlines?: Array<{
    id?: string;
    year?: number;
    round?: string;
    applicationDeadline?: string | null;
    financialAidDeadline?: string | null;
    decisionDate?: string | null;
    notes?: string | null;
    applicationFee?: number | null;
  }>;
  cases?: Array<{
    id: string;
    year: number;
    round?: string;
    result: string;
    gpaRange?: string;
    satRange?: string;
    tags?: string[];
  }>;
}

export interface EssayPrompt {
  id: string;
  type: string;
  prompt: string;
  promptZh?: string;
  wordLimit?: number;
  isRequired: boolean;
  aiTips?: string;
  aiCategory?: string;
}

export type { SchoolPredictionData as PredictionData } from '@/hooks/use-prediction';
