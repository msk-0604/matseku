export type Salon = {
  id: string;
  name: string;
  default_repair_days: number;
  subscription_status: string;
  line_channel_id: string | null;
  line_basic_id: string | null;
  line_bot_name: string | null;
  line_connected_at: string | null;
  trial_ends_at: string | null;
  referral_code: string | null;
  plan: "monthly" | "yearly" | null;
  reminder_template: string | null;
  stripe_subscription_id: string | null;
  line_test_code: string | null;
  line_webhook_verified_at: string | null;
  booking_lead_minutes: number;
  monthly_push_limit: number;
  lapsed_days: number;
  beta_started_at: string | null;
  beta_ends_at: string | null;
  data_retain_until: string | null;
  test_sent_at: string | null;
  current_period_end: string | null;
  deletion_requested_at: string | null;
};

/** salons テーブルからブラウザ側で読める列（秘密情報の列は権限上読めない） */
export const SALON_COLUMNS =
  "id, name, default_repair_days, subscription_status, line_channel_id, line_basic_id, line_bot_name, line_connected_at, trial_ends_at, referral_code, plan, reminder_template, stripe_subscription_id, line_test_code, line_webhook_verified_at, booking_lead_minutes, monthly_push_limit, lapsed_days, beta_started_at, beta_ends_at, data_retain_until, test_sent_at, current_period_end, deletion_requested_at";

export type Customer = {
  id: string;
  salon_id: string;
  name: string;
  name_kana: string;
  phone: string | null;
  birthday: string | null;
  memo: string | null;
  allergy_note: string | null;
  patch_test_on: string | null;
  sensitive_consent: boolean;
  line_user_id: string | null;
  line_blocked: boolean;
  repair_days: number | null;
  notify_opt_out: boolean;
  notify_consent_at: string | null;
  notify_opt_out_at: string | null;
  archived_at: string | null;
  created_at: string;
};

export type CustomerOverview = Customer & {
  last_visited_at: string | null;
  visit_count: number;
  total_spent: number;
  next_booking_at: string | null;
};

export type Visit = {
  id: string;
  salon_id: string;
  customer_id: string;
  visited_at: string;
  menu: string | null;
  price: number | null;
  lash_design: LashDesign;
  note: string | null;
  booking_id: string | null;
  staff_id: string | null;
  menu_id: string | null;
  products: string | null;
  next_repair_days: number | null;
  created_at: string;
};

export type VisitPhoto = {
  id: string;
  visit_id: string;
  storage_path: string;
};

export type ZoneLengths = {
  inner: number | null;
  center: number | null;
  outer: number | null;
};

/** マツエク設計（visits.lash_design に jsonb で保存） */
export type LashDesign = {
  technique?: string | null;
  length?: { left: ZoneLengths; right: ZoneLengths };
  curl?: string[];
  thickness?: number | null;
  count?: number | null;
  color?: string | null;
  glue?: string | null;
  next_note?: string | null;
};

export type Slot = {
  id: string;
  salon_id: string;
  staff_id: string;
  starts_at: string;
  ends_at: string;
  is_booked: boolean;
};

export type Booking = {
  id: string;
  salon_id: string;
  customer_id: string;
  slot_id: string | null;
  staff_id: string;
  menu_id: string | null;
  starts_at: string;
  ends_at: string;
  channel: string;
  note: string | null;
  status: "confirmed" | "canceled" | "completed" | "no_show";
  source: "reminder" | "direct";
  reminder_id: string | null;
  created_at: string;
};

export type Staff = { id: string; name: string; sort_order: number; is_active: boolean };

export type Menu = {
  id: string;
  name: string;
  duration_min: number;
  price: number | null;
  repair_days: number | null;
  is_active: boolean;
  sort_order: number;
};

export type BusinessHour = {
  weekday: number;
  opens_at: string;
  closes_at: string;
  break_start: string | null;
  break_end: string | null;
};

export type Closure = { id: string; staff_id: string | null; starts_at: string; ends_at: string; reason: string | null };
