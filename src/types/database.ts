export type UserRole = "admin" | "user";
export type PaymentMethod = "Cash" | "UPI" | "Bank Transfer";
export type PaymentStatus = "pending" | "confirmed" | "rejected";
export type ShoppingStatus = "Pending" | "Purchased" | "Cancelled";
export type SplitMethod = "equal" | "custom" | "percentage";
export type ApprovalStatus = "pending" | "approved" | "rejected";
export type BillType = "Room rent" | "Electricity" | "Water" | "Wi-Fi" | "Cooking gas" | "Other";
export type BillStatus = "unpaid" | "paid" | "overdue";

export const EXPENSE_CATEGORIES = [
  "Groceries",
  "Vegetables",
  "Milk and dairy",
  "Cooking gas",
  "Room rent",
  "Electricity",
  "Water",
  "Wi-Fi",
  "Cleaning supplies",
  "Repairs",
  "Other expenses",
] as const;

export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export const SHOPPING_CATEGORIES = [
  "Groceries",
  "Vegetables",
  "Milk and dairy",
  "Cooking gas",
  "Cleaning supplies",
  "Toiletries",
  "Snacks & Beverages",
  "Other",
] as const;

export const SHOPPING_UNITS = [
  "kg",
  "g",
  "litre",
  "ml",
  "packet",
  "pieces",
  "dozen",
  "bottle",
  "box",
] as const;

export interface Profile {
  id: string;
  user_id_code: string;
  full_name: string;
  email: string;
  phone: string | null;
  role: UserRole;
  is_active: boolean;
  must_change_password: boolean;
  avatar_url: string | null;
  created_at: string;
  updated_at: string;
}

export interface Room {
  id: string;
  name: string;
  code: string;
  description: string | null;
  address: string | null;
  weekly_budget_limit: number;
  monthly_budget_limit: number;
  currency: string;
  is_active: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface RoomMember {
  id: string;
  room_id: string;
  user_id: string;
  is_active: boolean;
  joined_at: string;
  left_at: string | null;
  profile?: Profile;
  room?: Room;
}

export interface MaintenanceSetting {
  id: string;
  room_id: string;
  weekly_amount_per_person: number;
  due_day_of_week: number;
  effective_from: string;
  notes: string | null;
  created_by: string | null;
  created_at: string;
}

export interface MaintenancePeriod {
  id: string;
  room_id: string;
  period_label: string;
  start_date: string;
  end_date: string;
  due_date: string;
  amount_per_person: number;
  active_member_count: number;
  expected_total: number;
  status: "open" | "closed";
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface MaintenancePayment {
  id: string;
  room_id: string;
  period_id: string;
  user_id: string;
  amount: number;
  payment_date: string;
  payment_method: PaymentMethod;
  transaction_reference: string | null;
  status: PaymentStatus;
  confirmed_by: string | null;
  confirmed_at: string | null;
  notes: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  user?: Pick<Profile, "id" | "full_name" | "user_id_code" | "email">;
  period?: Pick<MaintenancePeriod, "id" | "period_label" | "start_date" | "end_date" | "due_date" | "amount_per_person">;
}

export interface ShoppingItem {
  id: string;
  room_id: string;
  item_name: string;
  category: string;
  quantity: number;
  unit: string;
  estimated_price: number;
  actual_price: number | null;
  status: ShoppingStatus;
  is_low_stock: boolean;
  notes: string | null;
  added_by: string;
  assigned_to: string | null;
  purchased_by: string | null;
  purchased_at: string | null;
  receipt_url: string | null;
  created_at: string;
  updated_at: string;
  added_by_profile?: Pick<Profile, "id" | "full_name" | "user_id_code">;
  assigned_to_profile?: Pick<Profile, "id" | "full_name" | "user_id_code"> | null;
  purchased_by_profile?: Pick<Profile, "id" | "full_name" | "user_id_code"> | null;
}

export interface Purchase {
  id: string;
  room_id: string;
  shopping_item_id: string | null;
  item_name: string;
  category: string;
  quantity: number;
  unit: string;
  estimated_price: number;
  actual_price: number;
  purchased_by: string;
  added_by?: string;
  purchased_at: string;
  receipt_url: string | null;
  funded_from: "maintenance" | "personal";
  notes: string | null;
  created_at: string;
  purchased_by_profile?: Pick<Profile, "id" | "full_name" | "user_id_code">;
}

export interface ExpenseSplit {
  id: string;
  expense_id: string;
  user_id: string;
  share_amount: number;
  share_percentage: number | null;
  is_settled: boolean;
  settled_at: string | null;
  user?: Pick<Profile, "id" | "full_name" | "user_id_code">;
}

export interface Expense {
  id: string;
  room_id: string;
  title: string;
  amount: number;
  category: ExpenseCategory;
  paid_by: string;
  expense_date: string;
  receipt_url: string | null;
  description: string | null;
  split_method: SplitMethod;
  funded_from: "maintenance" | "personal_split";
  approval_status: ApprovalStatus;
  approved_by: string | null;
  approved_at: string | null;
  is_cancelled: boolean;
  created_by: string;
  created_at: string;
  updated_at: string;
  paid_by_profile?: Pick<Profile, "id" | "full_name" | "user_id_code">;
  splits?: ExpenseSplit[];
}

export interface Bill {
  id: string;
  room_id: string;
  bill_type: BillType;
  title: string;
  amount: number;
  billing_month: string;
  due_date: string;
  paid_date: string | null;
  status: BillStatus;
  receipt_url: string | null;
  notes: string | null;
  paid_by?: string | null;
  paid_by_name?: string | null;
  expense_id: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface NotificationItem {
  id: string;
  room_id: string | null;
  user_id: string;
  type: string;
  title: string;
  message: string;
  link: string | null;
  is_read: boolean;
  created_at: string;
}

export interface AuditLog {
  id: string;
  room_id: string | null;
  actor_id: string | null;
  actor_name: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  summary: string;
  old_values: Record<string, unknown> | null;
  new_values: Record<string, unknown> | null;
  created_at: string;
}
