import { useState } from "react";
import { PageHeader } from "../components/folio/PageHeader";
import { SupportContent } from "./support/SupportContent";
import { FeedbackDialog } from "./Feedback";

export function Support() {
  const [feedback, setFeedback] = useState(false);
  return (
    <>
      <PageHeader title="Support Marten" />
      <SupportContent compact onFeedback={() => setFeedback(true)} />
      <FeedbackDialog open={feedback} onClose={() => setFeedback(false)} />
    </>
  );
}
