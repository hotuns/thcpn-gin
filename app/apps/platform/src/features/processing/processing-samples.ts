import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type MediaItem } from "@thcpn/api";
import { usePolicyLimit } from "../../shared/config/system-policy";

export type Sample = Record<string, MediaItem>;

export function useProcessingSamples(workspace: string, streams: Record<string,string>, ndvi: boolean, enabled: boolean) {
  const [cutoff, setCutoff] = useState("");
  const [choice, choose] = useState("");
  const days = Math.min(30, usePolicyLimit("media_days", 30));
  const pageSize = Math.min(20, usePolicyLimit("media_page_size", 20));
  const query = useQuery({
    queryKey: ["processing-samples", workspace, streams, ndvi, cutoff, days, pageSize],
    enabled,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    staleTime: 5 * 60 * 1000,
    queryFn: async (): Promise<Sample[]> => {
      const end = cutoff ? new Date(cutoff) : new Date();
      const fetchImages = async (id: string) => (await api.media.dataStream(id, {
        start_time: new Date(end.getTime() - days * 86400000).toISOString(),
        end_time: end.toISOString(), page: 1, page_size: pageSize,
      })).items;
      if (!ndvi) return (await fetchImages(streams.image)).map(image => ({image}));
      const [nirImages, redImages] = await Promise.all([fetchImages(streams.nir), fetchImages(streams.red)]);
      // Same anchor, tolerance and tie break as the worker.
      const pairs: Sample[] = [];
      for (const nir of nirImages) {
        const delta = (red: MediaItem) => Math.abs(Date.parse(red.captured_at) - Date.parse(nir.captured_at));
        const red = [...redImages].sort((a,b) => delta(a)-delta(b) || Date.parse(a.captured_at)-Date.parse(b.captured_at))[0];
        if (red && delta(red) <= 120000) pairs.push({nir,red});
      }
      return pairs;
    },
  });
  const samples = query.data ?? [];
  const key = (sample: Sample) => (sample.nir ?? sample.image).id;
  const sample = samples.find(item => key(item) === choice) ?? samples[0];
  return {query, samples, sample, key, choose, cutoff, setCutoff};
}
