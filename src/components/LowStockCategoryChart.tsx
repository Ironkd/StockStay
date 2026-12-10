import React from "react";
import { formatQty } from "../utils/format";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from "recharts";

type Props = {
  data: Array<{ name: string; value: number }>;
};

export const LowStockCategoryChart: React.FC<Props> = ({ data }) => {
  if (data.length === 0) {
    return <div className="empty-state">No items are running low</div>;
  }
  return (
    <ResponsiveContainer width="100%" height={300}>
      <BarChart data={data}>
        <CartesianGrid strokeDasharray="3 3" />
        <XAxis dataKey="name" />
        <YAxis tickFormatter={(v: number) => formatQty(v)} />
        <Tooltip formatter={(v: unknown) => formatQty(v as number)} />
        <Legend />
        <Bar dataKey="value" fill="#3b82f6" name="In stock" />
      </BarChart>
    </ResponsiveContainer>
  );
};
