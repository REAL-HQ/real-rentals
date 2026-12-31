import { Component, type ErrorInfo, type ReactNode } from "react";
import { reportLovableError } from "@/lib/lovable-error-reporting";
import { isChunkLoadError, reloadOnceForChunkError } from "@/lib/chunk-reload";

// One admin tab failing shows a small notice in that tab only. The menu and
// the other tabs keep working.
type Props = { tab: string; children: ReactNode };
type State = { error: unknown };

export class AdminTabBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: unknown): State {
    return { error: error ?? new Error("Unknown error") };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    if (reloadOnceForChunkError(error)) return;
    console.error(error);
    reportLovableError(error, { boundary: "admin_tab", tab: this.props.tab, componentStack: info.componentStack ?? "" });
  }

  componentDidUpdate(prev: Props) {
    if (prev.tab !== this.props.tab && this.state.error) this.setState({ error: null });
  }

  render() {
    if (!this.state.error) return this.props.children;
    const update = isChunkLoadError(this.state.error);
    return (
      <div role="alert" data-testid="admin-tab-error" className="rounded-xl border border-[#E5E7EB] bg-white p-6 text-center">
        <p className="text-[15px] font-semibold text-[#141416]">{update ? "Update Available" : "This Tab Didn't Load"}</p>
        <div className="mt-4 flex justify-center gap-2">
          <button
            type="button"
            onClick={() => (update ? window.location.reload() : this.setState({ error: null }))}
            className="inline-flex items-center justify-center rounded-md bg-[#141416] px-4 py-2 text-sm font-medium text-white"
          >
            {update ? "Refresh" : "Try Again"}
          </button>
        </div>
      </div>
    );
  }
}
