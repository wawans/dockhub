import { Button } from '@/components/ui/button';
import { Card, CardAction, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Pagination,
  PaginationContent,
  PaginationEllipsis,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
} from '@/components/ui/pagination';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { cn } from '@/lib/utils';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { type ReactNode, useEffect, useMemo, useState } from 'react';

export interface ColumnDef<T> {
  key: string;
  header: string;
  cell: (row: T) => ReactNode;
  className?: string;
  hideBelowXl?: boolean;
  sortValue?: (row: T) => string | number;
}

export interface SortState {
  key: string;
  dir: 'asc' | 'desc';
}

export interface ServerPaginationConfig {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (pageSize: number) => void;
}

interface ResponsiveDataTableProps<T> {
  title?: string;
  headerAction?: ReactNode;
  toolbar?: ReactNode;
  rows: T[];
  rowKey: (row: T) => string;
  columns: ColumnDef<T>[];
  renderMobileCard: (row: T) => ReactNode;
  onRowClick?: (row: T) => void;
  emptyState?: ReactNode;
  emptyMessage?: string;
  defaultSort?: SortState;
  defaultPageSize?: number;
  pageSizeOptions?: number[];
  serverPagination?: ServerPaginationConfig;
  disablePagination?: boolean;
}

function buildPageList(
  current: number,
  totalPages: number,
): (number | 'ellipsis-start' | 'ellipsis-end')[] {
  if (totalPages <= 5) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }
  const pages: (number | 'ellipsis-start' | 'ellipsis-end')[] = [1];
  const start = Math.max(2, current - 1);
  const end = Math.min(totalPages - 1, current + 1);
  if (start > 2) pages.push('ellipsis-start');
  for (let p = start; p <= end; p++) pages.push(p);
  if (end < totalPages - 1) pages.push('ellipsis-end');
  pages.push(totalPages);
  return pages;
}

export function ResponsiveDataTable<T>({
  title,
  headerAction,
  toolbar,
  rows,
  rowKey,
  columns,
  renderMobileCard,
  onRowClick,
  emptyState,
  emptyMessage,
  defaultSort,
  defaultPageSize = 10,
  pageSizeOptions = [10, 25, 50, 100],
  serverPagination,
  disablePagination = false,
}: ResponsiveDataTableProps<T>) {
  const [sort, setSort] = useState<SortState | null>(defaultSort ?? null);
  const [clientPage, setClientPage] = useState(1);
  const [clientPageSize, setClientPageSize] = useState(defaultPageSize);

  const sortableCols = useMemo(() => columns.filter((col) => Boolean(col.sortValue)), [columns]);

  const sortedRows = useMemo(() => {
    if (!sort) return rows;
    const col = columns.find((c) => c.key === sort.key);
    if (!col?.sortValue) return rows;
    const getVal = col.sortValue;
    return [...rows].sort((a, b) => {
      const av = getVal(a);
      const bv = getVal(b);
      let cmp = 0;
      if (typeof av === 'number' && typeof bv === 'number') {
        cmp = av - bv;
      } else {
        cmp = String(av).localeCompare(String(bv), undefined, {
          numeric: true,
          sensitivity: 'base',
        });
      }
      return sort.dir === 'asc' ? cmp : -cmp;
    });
  }, [rows, sort, columns]);

  const activePageSize = serverPagination ? serverPagination.pageSize : clientPageSize;
  const totalItems = serverPagination ? serverPagination.total : sortedRows.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / activePageSize));
  const activePage = Math.min(serverPagination ? serverPagination.page : clientPage, totalPages);

  // Automatically clamp client page back into valid range when filters shrink the dataset
  useEffect(() => {
    if (!serverPagination && clientPage > totalPages) {
      setClientPage(1);
    }
  }, [serverPagination, clientPage, totalPages]);

  const visibleRows = useMemo(() => {
    if (disablePagination || serverPagination) {
      return sortedRows;
    }
    const startIdx = (activePage - 1) * activePageSize;
    return sortedRows.slice(startIdx, startIdx + activePageSize);
  }, [disablePagination, serverPagination, sortedRows, activePage, activePageSize]);

  const handlePageChange = (nextPage: number) => {
    const clamped = Math.max(1, Math.min(totalPages, nextPage));
    if (serverPagination) {
      serverPagination.onPageChange(clamped);
    } else {
      setClientPage(clamped);
    }
  };

  const handlePageSizeChange = (nextSize: number) => {
    if (serverPagination) {
      serverPagination.onPageSizeChange?.(nextSize);
      serverPagination.onPageChange(1);
    } else {
      setClientPageSize(nextSize);
      setClientPage(1);
    }
  };

  const toggleSort = (key: string) => {
    setSort((prev) => {
      if (!prev || prev.key !== key) return { key, dir: 'asc' };
      if (prev.dir === 'asc') return { key, dir: 'desc' };
      return null;
    });
  };

  if (rows.length === 0 && !toolbar && emptyState) {
    return <>{emptyState}</>;
  }

  const startItem = totalItems === 0 ? 0 : (activePage - 1) * activePageSize + 1;
  const endItem = Math.min(totalItems, activePage * activePageSize);
  const pageList = buildPageList(activePage, totalPages);

  return (
    <Card className="gap-0 overflow-hidden py-0">
      {(title || headerAction) && (
        <CardHeader className="flex flex-wrap items-center justify-between gap-2 border-b py-3">
          {title && <CardTitle className="text-sm font-medium">{title}</CardTitle>}
          {headerAction && (
            <CardAction className="flex flex-wrap items-center gap-2">{headerAction}</CardAction>
          )}
        </CardHeader>
      )}

      {toolbar && <div className="border-b bg-muted/20 px-4 py-3">{toolbar}</div>}

      {visibleRows.length === 0 ? (
        <div className="p-6">
          {emptyState ?? (
            <p className="text-center text-sm text-muted-foreground">
              {emptyMessage ?? 'No matching items found.'}
            </p>
          )}
        </div>
      ) : (
        <>
          {/* Desktop / Tablet DataTable (md:+) */}
          <div className="hidden md:block">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/50 hover:bg-muted/50">
                  {columns.map((col) => {
                    const isSorted = sort?.key === col.key;
                    return (
                      <TableHead
                        key={col.key}
                        className={cn(
                          'px-4 text-xs font-medium uppercase tracking-wider text-muted-foreground',
                          col.hideBelowXl && 'hidden xl:table-cell',
                          col.className,
                        )}
                      >
                        {col.sortValue ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="xs"
                            onClick={() => toggleSort(col.key)}
                            className="-ml-2 h-7 px-2 text-xs font-medium uppercase tracking-wider text-muted-foreground hover:text-foreground"
                          >
                            <span>{col.header}</span>
                            {isSorted && sort.dir === 'asc' ? (
                              <ArrowUp data-icon="inline-end" className="size-3.5 text-brand" />
                            ) : isSorted && sort.dir === 'desc' ? (
                              <ArrowDown data-icon="inline-end" className="size-3.5 text-brand" />
                            ) : (
                              <ArrowUpDown data-icon="inline-end" className="size-3 opacity-50" />
                            )}
                          </Button>
                        ) : (
                          col.header
                        )}
                      </TableHead>
                    );
                  })}
                </TableRow>
              </TableHeader>
              <TableBody>
                {visibleRows.map((row) => (
                  <TableRow
                    key={rowKey(row)}
                    tabIndex={onRowClick ? 0 : undefined}
                    onClick={onRowClick ? () => onRowClick(row) : undefined}
                    onKeyDown={
                      onRowClick
                        ? (e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              onRowClick(row);
                            }
                          }
                        : undefined
                    }
                    className={cn(onRowClick && 'cursor-pointer')}
                  >
                    {columns.map((col) => (
                      <TableCell
                        key={col.key}
                        className={cn(
                          'px-4 py-3',
                          col.hideBelowXl && 'hidden xl:table-cell',
                          col.className,
                        )}
                      >
                        {col.cell(row)}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          {/* Mobile Compact Card List (base / sm:) */}
          <div className="md:hidden">
            {sortableCols.length > 0 && (
              <div className="flex items-center justify-between gap-2 border-b bg-muted/30 px-4 py-2">
                <span className="text-xs text-muted-foreground">Sort by</span>
                <Select
                  value={sort ? `${sort.key}:${sort.dir}` : 'default'}
                  onValueChange={(val) => {
                    if (val === 'default') {
                      setSort(null);
                      return;
                    }
                    const [key, dir] = val.split(':');
                    if (key && (dir === 'asc' || dir === 'desc')) {
                      setSort({ key, dir });
                    }
                  }}
                >
                  <SelectTrigger size="sm" className="w-[180px]" aria-label="Sort items">
                    <SelectValue placeholder="Default order" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="default">Default order</SelectItem>
                      {sortableCols.flatMap((col) => [
                        <SelectItem key={`${col.key}:asc`} value={`${col.key}:asc`}>
                          {col.header} (A → Z)
                        </SelectItem>,
                        <SelectItem key={`${col.key}:desc`} value={`${col.key}:desc`}>
                          {col.header} (Z → A)
                        </SelectItem>,
                      ])}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </div>
            )}
            <div className="divide-y divide-border">
              {visibleRows.map((row) =>
                onRowClick ? (
                  <button
                    key={rowKey(row)}
                    type="button"
                    onClick={() => onRowClick(row)}
                    className="block w-full cursor-pointer p-4 text-left active:bg-muted/60"
                  >
                    {renderMobileCard(row)}
                  </button>
                ) : (
                  <div key={rowKey(row)} className="p-4">
                    {renderMobileCard(row)}
                  </div>
                ),
              )}
            </div>
          </div>

          {/* Built-in Responsive Pagination Footer (Client-side & Server-side Ready) */}
          {!disablePagination && totalItems > 0 && (
            <div className="flex flex-col gap-3 border-t bg-muted/15 px-4 py-2.5 text-xs sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center justify-between gap-3 sm:justify-start">
                <span className="font-mono text-muted-foreground tabular-nums">
                  Showing {startItem}–{endItem} of {totalItems}
                </span>
                <div className="flex items-center gap-1.5">
                  <span className="text-muted-foreground">Rows</span>
                  <Select
                    value={String(activePageSize)}
                    onValueChange={(v) => handlePageSizeChange(Number(v))}
                  >
                    <SelectTrigger
                      size="sm"
                      aria-label="Rows per page"
                      className="h-7 w-[72px] font-mono text-xs"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {pageSizeOptions.map((opt) => (
                          <SelectItem key={opt} value={String(opt)} className="font-mono text-xs">
                            {opt}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {totalPages > 1 && (
                <Pagination className="mx-0 w-auto justify-center sm:justify-end">
                  <PaginationContent>
                    <PaginationItem>
                      <PaginationPrevious
                        href="#prev"
                        aria-disabled={activePage <= 1}
                        className={cn(
                          'h-7 text-xs',
                          activePage <= 1 && 'pointer-events-none opacity-45',
                        )}
                        onClick={(e) => {
                          e.preventDefault();
                          handlePageChange(activePage - 1);
                        }}
                      />
                    </PaginationItem>

                    {pageList.map((entry) =>
                      entry === 'ellipsis-start' || entry === 'ellipsis-end' ? (
                        <PaginationItem key={entry}>
                          <PaginationEllipsis />
                        </PaginationItem>
                      ) : (
                        <PaginationItem key={entry}>
                          <PaginationLink
                            href={`#page-${entry}`}
                            size="icon-sm"
                            isActive={entry === activePage}
                            className="font-mono text-xs tabular-nums"
                            onClick={(e) => {
                              e.preventDefault();
                              handlePageChange(entry);
                            }}
                          >
                            {entry}
                          </PaginationLink>
                        </PaginationItem>
                      ),
                    )}

                    <PaginationItem>
                      <PaginationNext
                        href="#next"
                        aria-disabled={activePage >= totalPages}
                        className={cn(
                          'h-7 text-xs',
                          activePage >= totalPages && 'pointer-events-none opacity-45',
                        )}
                        onClick={(e) => {
                          e.preventDefault();
                          handlePageChange(activePage + 1);
                        }}
                      />
                    </PaginationItem>
                  </PaginationContent>
                </Pagination>
              )}
            </div>
          )}
        </>
      )}
    </Card>
  );
}
