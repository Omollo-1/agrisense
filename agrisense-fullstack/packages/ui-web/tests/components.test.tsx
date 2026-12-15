import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Alert, Button, Card, Input, Layout, RiskBadge } from "../src";

describe("Button", () => {
  it("fires onClick, and while loading is disabled, busy and does not fire", async () => {
    const onClick = vi.fn();
    const { rerender } = render(<Button onClick={onClick}>Save</Button>);
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onClick).toHaveBeenCalledTimes(1);

    rerender(
      <Button onClick={onClick} loading>
        Save
      </Button>,
    );
    const btn = screen.getByRole("button", { name: /save/i });
    expect(btn).toBeDisabled();
    expect(btn).toHaveAttribute("aria-busy", "true");
    await userEvent.click(btn);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("defaults to type=button so it never submits a form by accident", () => {
    render(<Button>Go</Button>);
    expect(screen.getByRole("button", { name: "Go" })).toHaveAttribute("type", "button");
  });
});

describe("Input", () => {
  it("links label, hint and error to the field for screen readers", () => {
    render(<Input label="Email" hint="We never share it" error="Enter a valid email" />);
    const input = screen.getByLabelText("Email");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAccessibleDescription("We never share it Enter a valid email");
  });

  it("is not marked invalid without an error", () => {
    render(<Input label="Name" />);
    expect(screen.getByLabelText("Name")).not.toHaveAttribute("aria-invalid");
  });

  it("password fields can be revealed and hidden", async () => {
    render(<Input label="Password" type="password" />);
    const input = screen.getByLabelText("Password");
    expect(input).toHaveAttribute("type", "password");
    await userEvent.click(screen.getByRole("button", { name: /show password/i }));
    expect(input).toHaveAttribute("type", "text");
    await userEvent.click(screen.getByRole("button", { name: /hide password/i }));
    expect(input).toHaveAttribute("type", "password");
  });
});

describe("Alert, Card, RiskBadge, Layout", () => {
  it("errors use role=alert, other tones role=status", () => {
    const { rerender } = render(<Alert>Bad</Alert>);
    expect(screen.getByRole("alert")).toHaveTextContent("Bad");
    rerender(<Alert tone="info">FYI</Alert>);
    expect(screen.getByRole("status")).toHaveTextContent("FYI");
  });

  it("Card renders a titled region", () => {
    render(<Card title="Zones">content</Card>);
    expect(screen.getByRole("region", { name: "Zones" })).toBeInTheDocument();
  });

  it("RiskBadge prints the level in text, not just colour", () => {
    render(<RiskBadge level="Severe" />);
    expect(screen.getByText("Severe")).toBeInTheDocument();
  });

  it("Layout offers a skip link and a main landmark", () => {
    render(
      <Layout actions={<button>Sign out</button>}>
        <p>hello</p>
      </Layout>,
    );
    expect(screen.getByRole("link", { name: /skip to main/i })).toHaveAttribute("href", "#main");
    expect(screen.getByRole("main")).toHaveTextContent("hello");
    expect(screen.getByRole("navigation", { name: "Account" })).toBeInTheDocument();
  });
});
