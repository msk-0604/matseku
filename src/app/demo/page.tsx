import { Suspense } from "react";
import type { Metadata } from "next";
import { connection } from "next/server";
import { todayJst } from "@/lib/date";
import { DemoApp } from "./demo-app";

export const metadata: Metadata = {
  title: "デモ体験",
  description: "リペアコールの画面を、架空のサロンのデータで体験できます（登録不要）。",
  robots: { index: false },
};

async function Demo() {
  await connection();
  return <DemoApp today={todayJst()} />;
}

/** 契約前の体験用。架空データだけを使い、DB・LINE・決済にはつながない */
export default function DemoPage() {
  return (
    <Suspense>
      <Demo />
    </Suspense>
  );
}
