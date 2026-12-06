import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import IngredientCamera from "../src/components/scanner/IngredientCamera";

// Mock camera helpers
vi.mock("@/lib/camera", () => ({
  isCameraSupported: () => ({ supported: false, reason: "Test environment" }),
  compressImageForUpload: vi.fn().mockResolvedValue({
    base64: "data:image/jpeg;base64,/9j/4AAQSkZJRg==",
    mimeType: "image/jpeg",
    originalSize: 2048,
    compressedSize: 1024,
  }),
  stopMediaTracks: vi.fn(),
}));

// Mock tesseract.js so we verify automatic OCR runs on Analyze with AI
const mockRecognize = vi.fn().mockResolvedValue({
  data: {
    text: "Ingredients: Refined Wheat Flour (Maida), Palm Oil, Iodised Salt, Flavour Enhancer (635), Colour (150d)",
  },
});

vi.mock("tesseract.js", () => ({
  default: { recognize: (...args: any[]) => mockRecognize(...args) },
  recognize: (...args: any[]) => mockRecognize(...args),
}));

describe("IngredientCamera Automatic OCR Pipeline", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("automatically extracts ingredient text via Tesseract OCR before invoking onAnalyzeImage", async () => {
    const onAnalyzeImage = vi.fn();
    const onAnalyzeText = vi.fn();

    const { container } = render(
      <IngredientCamera
        onAnalyzeImage={onAnalyzeImage}
        onAnalyzeText={onAnalyzeText}
        isScanning={false}
      />
    );

    // Upload a label photo via the hidden file input
    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(fileInput).not.toBeNull();

    const fakeFile = new File(["fake-image"], "maggi-label.jpg", { type: "image/jpeg" });
    fireEvent.change(fileInput, { target: { files: [fakeFile] } });

    // Wait for the "Analyze with AI" button to appear
    const analyzeBtn = await screen.findByText("Analyze with AI");
    fireEvent.click(analyzeBtn);

    // Must automatically run Tesseract OCR and pass the extracted text to onAnalyzeImage!
    await waitFor(() => {
      expect(mockRecognize).toHaveBeenCalledTimes(1);
      expect(onAnalyzeImage).toHaveBeenCalledTimes(1);
    });

    const [imgArg, mimeArg, extractedTextArg] = onAnalyzeImage.mock.calls[0];
    expect(imgArg).toBe("data:image/jpeg;base64,/9j/4AAQSkZJRg==");
    expect(mimeArg).toBe("image/jpeg");
    expect(extractedTextArg).toContain("Refined Wheat Flour (Maida)");
    expect(extractedTextArg).toContain("Flavour Enhancer (635)");
  });

  it("submits edited text via onAnalyzeText when user previews and edits OCR text", async () => {
    const onAnalyzeImage = vi.fn();
    const onAnalyzeText = vi.fn();

    const { container } = render(
      <IngredientCamera
        onAnalyzeImage={onAnalyzeImage}
        onAnalyzeText={onAnalyzeText}
        isScanning={false}
      />
    );

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    const fakeFile = new File(["fake-image"], "maida-label.jpg", { type: "image/jpeg" });
    fireEvent.change(fileInput, { target: { files: [fakeFile] } });

    const previewBtn = await screen.findByText("Preview Text");
    fireEvent.click(previewBtn);

    const textarea = await screen.findByPlaceholderText("Ingredients text from label...");
    fireEvent.change(textarea, { target: { value: "Refined Wheat Flour (Maida), Palm Oil, INS 635" } });

    const analyzeBtn = screen.getByText("Analyze with AI");
    fireEvent.click(analyzeBtn);

    await waitFor(() => {
      expect(onAnalyzeText).toHaveBeenCalledWith("Refined Wheat Flour (Maida), Palm Oil, INS 635");
    });
    expect(onAnalyzeImage).not.toHaveBeenCalled();
  });
});
