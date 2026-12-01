import type { OrderStatus, PaymentMethod } from "@/types/order";

export type DetentionStatus = "received" | "materials_sent" | "completed" | "cancelled";

export const DETENTION_STATUS_LABEL: Record<DetentionStatus, string> = {
  received: "접수(자료 발송 대기)",
  materials_sent: "자료 발송 완료(학습 확인 대기)",
  completed: "수료증 발송 완료",
  cancelled: "취소",
};

export type DetentionCourse = {
  id: number;
  title: string;
  price: number;
  category: string;
};

export type DetentionInfo = {
  fee_amount: number;
  wait_days: number;
  courses: DetentionCourse[];
  counseling: DetentionCourse[];
  bulk_discount_threshold: number;
  bulk_discount_amount: number;
};

export type DetentionApplyPayload = {
  course_ids: number[];
  own_course_ids: number[];
  payment_method: PaymentMethod;
  inmate_name: string;
  inmate_birth: string;
  inmate_number: string;
  facility_name: string;
  postal_code?: string;
  address: string;
  delivery_note?: string;
  contact_phone: string;
  applicant_relation: string;
  agree_privacy: boolean;
  // 직접 무통장입금일 때만.
  depositor_name?: string;
};

export type AdminDetentionOrder = {
  order_id: number;
  course_title: string;
  amount: number;
  status: OrderStatus;
  is_fee: boolean;
  is_own: boolean;
  document_id: number | null;
  issue_number: string | null;
  pdf_url: string | null;
  pledge_pdf_url: string | null;
  recipient_name?: string | null;
  // 신청자 본인 수강 강의의 온라인 수료 여부(강의가 아니면 null).
  own_completed?: boolean | null;
};

export type AdminDetentionRow = {
  id: number;
  status: DetentionStatus;
  created_at: string;
  buyer_username: string;
  buyer_email: string;
  inmate_name: string;
  inmate_birth: string;
  inmate_number: string;
  facility_name: string;
  postal_code: string | null;
  address: string;
  delivery_note: string | null;
  contact_phone: string;
  certificate_email: string;
  applicant_relation: string | null;
  tracking_number: string | null;
  admin_memo: string | null;
  materials_sent_at: string | null;
  learning_confirmed_at: string | null;
  confirm_available_at: string | null;
  completed_at: string | null;
  paid: boolean;
  total: number;
  orders: AdminDetentionOrder[];
};

export type DetentionMineCert = {
  order_id: number;
  document_id: number;
  course_title: string;
  issue_number: string;
  pdf_url: string | null;
  pledge_pdf_url: string | null;
};

export type DetentionMineRow = {
  id: number;
  bundle_id: string;
  status: DetentionStatus;
  inmate_name: string;
  course_titles: string[];
  total: number;
  paid: boolean;
  tracking_number: string | null;
  created_at: string;
  materials_sent_at: string | null;
  learning_confirmed_at: string | null;
  confirm_available_at: string | null;
  completed_at: string | null;
  certificates: DetentionMineCert[];
};
