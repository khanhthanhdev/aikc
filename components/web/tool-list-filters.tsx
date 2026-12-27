"use client";

import { LoaderIcon, SearchIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useQueryStates, type Values } from "nuqs";
import { useEffect, useRef, useState, useTransition } from "react";
import { Stack } from "~/components/common/stack";
import { Input } from "~/components/web/ui/input";
import { Select } from "~/components/web/ui/select";
import { userRoles } from "~/config/roles";
import { useDebounce } from "~/hooks/use-debounce";
import type { CategoryMany } from "~/server/categories/payloads";
import { searchParams } from "~/server/tools/search-params";

export interface ToolListFiltersProps {
  categories?: CategoryMany[];
  placeholder?: string;
  /** Hide the search box, e.g. where the page has its own (the homepage). */
  showSearch?: boolean;
}

export const ToolListFilters = ({
  categories,
  placeholder,
  showSearch = true,
}: ToolListFiltersProps) => {
  const t = useTranslations("Filters");
  const tRoles = useTranslations("Roles");
  const locale = useLocale();
  const [isLoading, startTransition] = useTransition();
  const [filters, setFilters] = useQueryStates(searchParams, {
    shallow: false,
    startTransition,
  });
  const [inputValue, setInputValue] = useState(filters.q || "");
  const q = useDebounce(inputValue, 300);
  const lastQ = useRef(q);

  const updateFilters = (values: Partial<Values<typeof searchParams>>) => {
    setFilters({ ...values, page: null });
  };

  useEffect(() => {
    // Next keeps a page you leave hidden and runs its effects again when you
    // return. Only a changed search may reach the URL, not the remembered one
    if (q === lastQ.current) {
      return;
    }
    lastQ.current = q;
    setFilters((prev) => ({
      ...prev,
      q: q || null,
      page: q && q !== prev.q ? null : prev.page,
    }));
  }, [q, setFilters]);

  useEffect(() => {
    setInputValue(filters.q || "");
  }, [filters]);

  const sortOptions = [
    { value: "publishedAt.desc", label: t("sortNewest") },
    { value: "publishedAt.asc", label: t("sortOldest") },
    { value: "name.asc", label: t("sortNameAsc") },
    { value: "name.desc", label: t("sortNameDesc") },
  ];

  const pricingOptions = [
    { value: "free", label: t("pricingFree") },
    { value: "freemium", label: t("pricingFreemium") },
    { value: "open-source", label: t("pricingOpenSource") },
    { value: "paid", label: t("pricingPaid") },
  ];

  return (
    <Stack className="w-full">
      {showSearch ? (
        <div className="relative min-w-0 grow">
          <div className="pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 opacity-50">
            {isLoading ? (
              <LoaderIcon className="animate-spin" />
            ) : (
              <SearchIcon />
            )}
          </div>

          <Input
            className="w-full truncate pl-10"
            onChange={(e) => setInputValue(e.target.value)}
            placeholder={placeholder || t("searchPlaceholder")}
            size="lg"
            value={inputValue}
          />
        </div>
      ) : (
        <div className="grow max-sm:hidden" />
      )}

      {categories && (
        <Select
          aria-label={t("filterByCategory")}
          className="min-w-40 max-sm:flex-1"
          onChange={(e) => updateFilters({ category: e.target.value })}
          size="lg"
          value={filters.category}
        >
          <option value="">{t("allCategories")}</option>

          {categories.map((category) => (
            <option key={category.slug} value={category.slug}>
              {locale === "vi"
                ? (category.labelVi ??
                  category.label ??
                  category.nameVi ??
                  category.name)
                : (category.label ?? category.name)}
            </option>
          ))}
        </Select>
      )}

      <Select
        aria-label={t("filterByPricing")}
        className="min-w-36 max-sm:flex-1"
        onChange={(e) => updateFilters({ pricing: e.target.value })}
        size="lg"
        value={filters.pricing}
      >
        <option value="">{t("allPricing")}</option>

        {pricingOptions.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </Select>

      <Select
        aria-label={tRoles("filterByRole")}
        className="min-w-40 max-sm:flex-1"
        onChange={(e) => updateFilters({ role: e.target.value })}
        size="lg"
        value={filters.role}
      >
        <option value="">{tRoles("allRoles")}</option>

        {userRoles.map((role) => (
          <option key={role} value={role}>
            {tRoles(`${role}.label`)}
          </option>
        ))}
      </Select>

      <Select
        aria-label={t("sortBy")}
        className="min-w-36 max-sm:flex-1"
        onChange={(e) => updateFilters({ sort: e.target.value })}
        size="lg"
        value={filters.sort}
      >
        <option disabled value="">
          {t("orderBy")}
        </option>

        {sortOptions.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </Select>
    </Stack>
  );
};
