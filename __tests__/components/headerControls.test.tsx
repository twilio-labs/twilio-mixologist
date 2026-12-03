import { describe, test, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import type { Event } from "@/types";
import { EventState } from "@/lib/utils";

const { toast } = vi.hoisted(() => ({ toast: vi.fn() }));

vi.mock("cookies-next", () => ({ getCookie: () => "mixologist" }));
vi.mock("@/components/ui/use-toast", () => ({ useToast: () => ({ toast }) }));
// The popovers aren't under test here.
vi.mock("@/app/(master-layout)/event/[slug]/orders/broadcast-popover-content", () => ({
  default: () => null,
}));
vi.mock("@/app/(master-layout)/event/[slug]/orders/custom-order-popover-content", () => ({
  default: () => null,
}));

import HeaderControls from "@/app/(master-layout)/event/[slug]/orders/headerControls";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function renderControls(state: EventState, updateEvent: any) {
  render(
    <HeaderControls
      event={{ slug: "e", state, selection: { items: [], modifiers: [] } } as unknown as Event}
      updateEvent={updateEvent}
    />,
  );
  return screen.getByTestId("pause-orders");
}

describe("HeaderControls pause and resume", () => {
  test("pausing confirms only after the update was saved", async () => {
    const updateEvent = vi.fn().mockResolvedValue(undefined);
    fireEvent.click(renderControls(EventState.OPEN, updateEvent));
    await waitFor(() => expect(toast).toHaveBeenCalled());
    expect(updateEvent).toHaveBeenCalledWith({ state: EventState.CLOSED });
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Orders Paused" }));
  });

  test("a failed pause says so, and never claims orders are paused", async () => {
    const updateEvent = vi.fn().mockRejectedValue(new Error("status 401"));
    fireEvent.click(renderControls(EventState.OPEN, updateEvent));
    await waitFor(() => expect(toast).toHaveBeenCalled());
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({ variant: "destructive", title: "Couldn't pause orders" }),
    );
    expect(toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: "Orders Paused" }));
  });

  test("a failed resume says so", async () => {
    const updateEvent = vi.fn().mockRejectedValue(new Error("status 500"));
    fireEvent.click(renderControls(EventState.CLOSED, updateEvent));
    await waitFor(() => expect(toast).toHaveBeenCalled());
    expect(updateEvent).toHaveBeenCalledWith({ state: EventState.OPEN });
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({ variant: "destructive", title: "Couldn't resume orders" }),
    );
  });

  test("the button is usable again after a failure", async () => {
    const updateEvent = vi.fn().mockRejectedValue(new Error("status 500"));
    const button = renderControls(EventState.OPEN, updateEvent) as HTMLButtonElement;
    fireEvent.click(button);
    await waitFor(() => expect(toast).toHaveBeenCalled());
    await waitFor(() => expect(button.disabled).toBe(false));
  });
});
