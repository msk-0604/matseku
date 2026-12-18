import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireSalon } from "@/lib/auth";
import { jstDate, jstTime, todayJst } from "@/lib/date";
import { loadStaffAndMenus } from "@/lib/schedule";
import type { Booking } from "@/lib/types";
import { BookingForm } from "@/components/booking-form";
import { ConfirmSubmit } from "@/components/confirm-submit";
import { PageLoading } from "@/components/loading";
import { cancelBooking, saveBooking } from "../../actions";

export const metadata: Metadata = { title: "予約の変更" };

export default function EditBookingPage({ params }: PageProps<"/app/bookings/[id]/edit">) {
  return (
    <Suspense fallback={<PageLoading />}>
      <EditBooking params={params} />
    </Suspense>
  );
}

async function EditBooking({ params }: { params: PageProps<"/app/bookings/[id]/edit">["params"] }) {
  const { id } = await params;
  const { supabase } = await requireSalon();
  const [{ data: booking }, { staff, menus }] = await Promise.all([
    supabase.from("bookings").select("*, customers(id, name)").eq("id", id).maybeSingle<Booking & { customers: { id: string; name: string } }>(),
    loadStaffAndMenus(supabase),
  ]);
  if (!booking) notFound();

  const back = `/app/customers/${booking.customers.id}`;
  if (booking.status !== "confirmed") {
    return (
      <div className="space-y-3">
        <Link href={back} className="text-sm text-neutral-500">← {booking.customers.name}さん</Link>
        <p className="card text-sm">この予約は{booking.status === "canceled" ? "取り消し済み" : "来店済み"}のため変更できません。</p>
      </div>
    );
  }

  const duration = Math.round((new Date(booking.ends_at).getTime() - new Date(booking.starts_at).getTime()) / 60_000);
  return (
    <>
      <Link href={back} className="text-sm text-neutral-500">← {booking.customers.name}さん</Link>
      <h1 className="mt-2 mb-4 text-xl font-bold">予約の変更</h1>
      <BookingForm
        action={saveBooking.bind(null, booking.id)}
        customers={[]}
        fixedCustomer={booking.customers}
        staff={staff}
        menus={menus}
        minDate={todayJst()}
        submitLabel="変更を保存する"
        initial={{
          date: jstDate(booking.starts_at),
          start: jstTime(booking.starts_at),
          duration,
          channel: booking.channel,
          staffId: booking.staff_id,
          menuId: booking.menu_id ?? "",
          note: booking.note ?? "",
        }}
      />
      <form action={cancelBooking.bind(null, booking.id)} className="mt-8 border-t border-neutral-200 pt-6">
        <ConfirmSubmit className="btn-danger w-full" message="この予約を取り消します。よろしいですか？（お客さまへの連絡はサロンから行ってください）">
          この予約を取り消す
        </ConfirmSubmit>
      </form>
    </>
  );
}
