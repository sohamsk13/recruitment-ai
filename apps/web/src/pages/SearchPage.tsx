import { useQuery } from "@tanstack/react-query";
import { Search } from "lucide-react";
import { useState } from "react";
import { useSearchParams } from "react-router-dom";

import PageHeader from "../components/PageHeader";
import { api } from "../lib/api";
import { Spinner } from "../components/ui";

export default function SearchPage() {
  const [params] = useSearchParams();
  const initial = params.get("q") ?? "built high throughput payment services with kafka";
  const [query, setQuery] = useState(initial);
  const [submitted, setSubmitted] = useState(initial);
  const { data, isFetching } = useQuery({
    queryKey: ["search", submitted],
    queryFn: () => api.search(submitted),
    enabled: submitted.trim().length > 2,
  });

  return (
    <>
      <PageHeader
        crumbs={[{ label: "Intelligence" }]}
        title="Semantic search"
        subtitle={<span className="text-2xs text-mist-600">hybrid retrieval over resume chunks</span>}
      />
      <div className="px-4 py-4 sm:px-6">
        <p className="max-w-[760px] text-2xs text-mist-500">
          Cosine similarity from local embeddings blended with keyword rank. Results are passages, not
          profiles, so every hit already carries its evidence.
        </p>

      <form
        className="mt-4 flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          setSubmitted(query);
        }}
      >
        <div className="relative flex-1">
          <Search size={13} className="absolute left-3 top-2.5 text-mist-600" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="w-full rounded-lg border border-ink-600 bg-ink-850 py-2 pl-8 pr-3 text-sm text-mist-100 outline-none focus:border-iris-600"
            placeholder="Find backend engineers who have built high-throughput payment systems"
          />
        </div>
        <button className="btn btn-primary" type="submit">
          {isFetching ? <Spinner /> : null} Search
        </button>
      </form>

      <div className="mt-4 space-y-2">
        {data?.results.map((hit) => (
          <div key={hit.id} className="panel px-4 py-3">
            <div className="flex items-center gap-2">
              <span className="text-[15px] font-medium text-mist-100">{hit.full_name}</span>
              <span className="text-2xs text-mist-600">{hit.headline}</span>
              <span className="ml-auto mono-num text-2xs text-mist-500">
                {hit.score.toFixed(3)} · vector {Number(hit.vector_score).toFixed(2)} · keyword{" "}
                {Number(hit.keyword_score).toFixed(2)}
              </span>
            </div>
            <p className="mt-1.5 font-mono text-2xs leading-relaxed text-mist-400">{hit.content}</p>
            <div className="mt-1 text-2xs text-mist-600">
              {hit.section} · characters {hit.start_offset}–{hit.end_offset}
            </div>
          </div>
        ))}
        {data && data.results.length === 0 ? (
          <div className="text-xs text-mist-600">No chunks matched.</div>
        ) : null}
      </div>
    </div>
    </>
  );
}
