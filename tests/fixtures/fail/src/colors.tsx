export const tokens = {
  ink: "#1f2933",
  border: "#0277BD",
  wash: "rgb(248 250 252)",
  focus: "oklch(0.62 0.19 259)",
};

export function BadgeRow() {
  return (
    <div className="bg-slate-100 text-blue-600 border border-gray-300">
      <span className="text-white bg-black">标签</span>
      <span className="ring-2 ring-zinc-200 from-amber-50 to-rose-500">渐变</span>
    </div>
  );
}
