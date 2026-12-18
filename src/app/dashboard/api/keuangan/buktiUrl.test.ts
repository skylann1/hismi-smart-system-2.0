import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/firebase/financialServices", () => ({
  submitPayment: vi.fn(async () => ({ success: true })),
  getPaymentsByUser: vi.fn(),
  addTransaction: vi.fn(async () => ({ success: true })),
  getTransactions: vi.fn(),
}));
vi.mock("@/lib/firebase/config", () => ({ app: {} }));
vi.mock("firebase/firestore", () => ({
  getFirestore: vi.fn(() => ({})),
  doc: vi.fn(() => ({})),
  updateDoc: vi.fn(async () => undefined),
  deleteDoc: vi.fn(),
  getDoc: vi.fn(),
}));

import { submitPayment, addTransaction } from "@/lib/firebase/financialServices";
import { updateDoc } from "firebase/firestore";
import { POST as bayarPOST } from "./bayar/route";
import { POST as transaksiPOST } from "./transaksi/route";
import { PUT as transaksiPUT } from "./transaksi/[id]/route";

const json = (url: string, method: string, body: unknown) =>
  new NextRequest(url, { method, body: JSON.stringify(body), headers: { "content-type": "application/json" } });

const payment = (buktiUrl: string) => ({
  userId: "u1", nama: "Budi", nim: "1", divisi: "kominfo", bulan: "Januari", tahun: "2026",
  jumlah: 10000, buktiUrl, namaPengirim: "Budi", tanggalTransfer: "2026-01-01",
});
const transaction = (buktiUrl?: string) => ({
  tipe: "pengeluaran", judul: "ATK", deskripsi: "-", jumlah: 5000, tanggal: "2026-01-01", kategori: "ATK",
  createdBy: "u1", createdByName: "Budi", ...(buktiUrl !== undefined ? { buktiUrl } : {}),
});

beforeEach(() => {
  vi.mocked(submitPayment).mockClear();
  vi.mocked(addTransaction).mockClear();
  vi.mocked(updateDoc).mockClear();
});

describe("buktiUrl must be a local upload", () => {
  it("bayar POST rejects an external buktiUrl and does not store it", async () => {
    const res = await bayarPOST(json("http://localhost/dashboard/api/keuangan/bayar", "POST", payment("https://evil.example/p.png")));
    expect(res.status).toBe(400);
    expect(submitPayment).not.toHaveBeenCalled();
  });

  it("bayar POST accepts a payment-proofs upload", async () => {
    const res = await bayarPOST(json("http://localhost/dashboard/api/keuangan/bayar", "POST", payment("/uploads/payment-proofs/1-ab.png")));
    expect(res.status).toBe(200);
    expect(submitPayment).toHaveBeenCalledOnce();
  });

  it("transaksi POST rejects an external buktiUrl", async () => {
    const res = await transaksiPOST(json("http://localhost/dashboard/api/keuangan/transaksi", "POST", transaction("https://evil.example/p.png")));
    expect(res.status).toBe(400);
    expect(addTransaction).not.toHaveBeenCalled();
  });

  it("transaksi POST still allows a transaction without proof", async () => {
    const res = await transaksiPOST(json("http://localhost/dashboard/api/keuangan/transaksi", "POST", transaction()));
    expect(res.status).toBe(200);
    expect(addTransaction).toHaveBeenCalledOnce();
  });

  it("transaksi PUT rejects an external buktiUrl and does not write", async () => {
    const res = await transaksiPUT(
      json("http://localhost/dashboard/api/keuangan/transaksi/t1", "PUT", { buktiUrl: "https://evil.example/p.png" }),
      { params: Promise.resolve({ id: "t1" }) }
    );
    expect(res.status).toBe(400);
    expect(updateDoc).not.toHaveBeenCalled();
  });
});
