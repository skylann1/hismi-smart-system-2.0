import { NextRequest, NextResponse } from "next/server";
import { uploadImage } from "@/lib/storage";

export async function POST(req: NextRequest) {
    try {
        const formData = await req.formData();
        const file = formData.get("file");
        const folder = (formData.get("folder") as string | null) || "uploads";

        if (!(file instanceof File)) {
            return NextResponse.json({ success: false, message: "No file provided" }, { status: 400 });
        }

        const result = await uploadImage(file, folder);
        if (!result.success) {
            return NextResponse.json({ success: false, message: result.error }, { status: 400 });
        }

        return NextResponse.json({ success: true, url: result.url });
    } catch (error) {
        console.error("Error uploading image:", error);
        return NextResponse.json(
            {
                success: false,
                message: error instanceof Error ? error.message : "Internal server error",
            },
            { status: 500 }
        );
    }
}
