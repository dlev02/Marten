import { useRef, useState } from "react";
import { Download, Copy, Upload } from "lucide-react";
import { Button, Modal, useToast } from "../../components/folio/ui";
import { download } from "../../lib/format";
import { runImportWorker } from "../../lib/importWorker";

export function LayoutSample({ onClose }: { onClose: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [json, setJson] = useState("");
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  async function read(file: File) {
    setBusy(true);
    setJson("");
    try {
      setJson(await runImportWorker("layoutSample", [file]));
    } catch {
      toast("Choose a readable Excel, CSV or TSV file up to 25 MB.", true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      open
      onClose={onClose}
      title="Private layout sample"
      wide
      description="Your file stays on this device. Review the JSON before sharing it."
    >
      <div className="transaction-import">
        <input
          ref={input}
          className="sr-only"
          type="file"
          aria-label="Choose file for private sample"
          accept=".xlsx,.csv,.tsv"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void read(file);
            e.target.value = "";
          }}
        />
        <Button
          disabled={busy}
          icon={<Upload size={16} />}
          onClick={() => input.current?.click()}
        >
          {busy ? "Preparing sample…" : "Choose Excel, CSV or TSV"}
        </Button>
        {json && (
          <>
            <ul>
              <li>Names, accounts and notes replaced</li>
              <li>Dates shifted and amounts simulated</li>
              <li>
                Formula text removed. Layout, signs and date spacing remain.
              </li>
            </ul>
            <pre className="layout-json" tabIndex={0}>
              {json}
            </pre>
          </>
        )}
        <div className="modal-actions">
          <Button onClick={onClose}>Close</Button>
          {json && (
            <>
              <Button
                icon={<Copy size={16} />}
                onClick={() =>
                  void (async () => {
                    try {
                      await navigator.clipboard.writeText(json);
                      toast("JSON copied.");
                    } catch {
                      toast(
                        "Copy unavailable. Download the JSON instead.",
                        true,
                      );
                    }
                  })()
                }
              >
                Copy JSON
              </Button>
              <Button
                tone="primary"
                icon={<Download size={16} />}
                onClick={() =>
                  download("layout-sample.json", json, "application/json")
                }
              >
                Download JSON
              </Button>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
