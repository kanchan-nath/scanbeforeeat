import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import ScannerPage from "../src/app/scanner/page";

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
  }),
  usePathname: () => "/scanner",
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({
    user: {
      id: "test_user_1",
      email: "user@example.com",
      plan: "free",
      scansLimit: 15,
      scansUsed: 2,
      remainingScans: 13,
    },
    loading: false,
    refreshProfile: vi.fn(),
  }),
}));

const mockPerformScan = vi.fn();

vi.mock("@/lib/api", () => ({
  performScan: (...args: any[]) => mockPerformScan(...args),
  fetchAiStatus: vi.fn().mockResolvedValue({
    nvidiaConfigured: false,
    model: "meta/llama-3.2-11b-vision-instruct",
    textModel: "meta/llama-3.1-70b-instruct",
    fallbackReady: true,
    engine: "Scientific Toxicology Engine (Built-in)",
  }),
  fetchProduct: vi.fn(),
}));

vi.mock("@/components/scanner/BarcodeCamera", () => ({
  default: ({ onDetected }: { onDetected: (code: string) => void }) => (
    <div data-testid="barcode-camera-mock">
      <button onClick={() => onDetected("8909999888877")}>Scan Unlisted Barcode</button>
    </div>
  ),
}));

vi.mock("@/components/scanner/IngredientCamera", () => ({
  default: () => <div data-testid="ingredient-camera-mock">Ingredient Lens Active</div>,
}));

describe("Barcode Not Listed in Database — Pop-up Alert & Ingredient Lens Redirect", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows a pop-up alert when barcode is not in Open Food Facts and switches to Ingredient Lens when clicked", async () => {
    const notFoundErr: any = new Error(
      "This product (barcode 8909999888877) is not listed in our database or Open Food Facts. Please switch to the Ingredient Lens tab and snap a photo of the ingredients list."
    );
    notFoundErr.code = "PRODUCT_NOT_FOUND";
    notFoundErr.barcode = "8909999888877";
    notFoundErr.suggestedAction = "USE_INGREDIENT_LENS";
    mockPerformScan.mockRejectedValueOnce(notFoundErr);

    render(<ScannerPage />);

    fireEvent.click(screen.getByText("Scan Unlisted Barcode"));

    // Pop-up alertdialog must appear with clear message and CTA button
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toBeDefined();
    expect(dialog.textContent).toMatch(/not listed in our database/i);
    expect(dialog.textContent).toMatch(/8909999888877/);

    // Clicking the CTA switches straight to the Ingredient Lens (photo scan) tab
    const switchBtn = screen.getByRole("button", { name: /Use Ingredient Lens/i });
    fireEvent.click(switchBtn);

    await waitFor(() => {
      expect(screen.getByTestId("ingredient-camera-mock")).toBeDefined();
    });
  });

  it("shows an honest alert without fake results when Ingredient Lens image has no readable ingredients", async () => {
    const unreadableErr: any = new Error(
      "Could not read legible ingredients from this photo. Please retake a closer, well-lit photo of the ingredients list or paste the text directly."
    );
    unreadableErr.code = "NO_INGREDIENTS_DATA";
    mockPerformScan.mockRejectedValueOnce(unreadableErr);

    render(<ScannerPage />);
    fireEvent.click(screen.getByText("Scan Unlisted Barcode"));

    const errorBanner = await screen.findByText(/Could not read legible ingredients/i);
    expect(errorBanner).toBeDefined();
    // Must NOT render a fake ScanResultCard
    expect(screen.queryByText("Verified Food Monograph")).toBeNull();
  });
});
