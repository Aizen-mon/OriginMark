import { useState } from "react";
import { Link } from "react-router";
import { Download } from "lucide-react";
import { Button, Empty, ErrorNote, PageHeader, Spinner, Table, Td } from "@/components/ui";
import { useApi } from "@/lib/api";
import { useData } from "@/lib/useData";
import { formatDateTime } from "@/lib/format";
import { useBrand } from "./BrandLayout";

interface Customer {
  id: string;
  productName: string;
  city: string | null;
  phone: string | null;
  consentAt: string | null;
  claimedAt: string;
}

export default function Customers() {
  const { brand, base } = useBrand();
  const api = useApi();
  const { data, error, loading } = useData(() => api.get<{ customers: Customer[] }>(`/brands/${brand.id}/customers`), [brand.id]);
  const [exportError, setExportError] = useState<string | null>(null);

  return (
    <>
      <PageHeader
        title="Customers"
        subtitle={
          brand.settings.phoneCapture
            ? "Shoppers who claimed a pack. Phone numbers are shared only with consent and stored encrypted."
            : "Shoppers who claimed a pack."
        }
        actions={
          brand.role === "owner" &&
          brand.settings.phoneCapture && (
            <Button
              variant="secondary"
              onClick={() => api.download(`/brands/${brand.id}/customers/export.csv`, "customers.csv").catch((e) => setExportError(e.message))}
            >
              <Download size={16} /> Export phones
            </Button>
          )
        }
      />
      <div className="space-y-4">
        <ErrorNote message={error ?? exportError} />
        {!brand.settings.phoneCapture && (
          <p className="text-sm text-slate-500">
            Phone capture is off. Turn it on in <Link to={`${base}/settings`} className="text-emerald-700 underline">Settings</Link> to
            let shoppers leave their number when they claim.
          </p>
        )}
        {loading && !data && <Spinner />}
        {data && data.customers.length === 0 && <Empty>No claims yet.</Empty>}
        {data && data.customers.length > 0 && (
          <Table head={["Claimed", "Product", "City", "Phone"]}>
            {data.customers.map((c) => (
              <tr key={c.id}>
                <Td>{formatDateTime(c.claimedAt)}</Td>
                <Td>{c.productName}</Td>
                <Td>{c.city ?? "—"}</Td>
                <Td className="font-mono text-xs">{c.phone ?? "—"}</Td>
              </tr>
            ))}
          </Table>
        )}
      </div>
    </>
  );
}
