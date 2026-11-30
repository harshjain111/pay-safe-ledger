import { SectionNav } from '@/components/layout/SectionNav';

/** Process · Finalized · Increments · Salary slips */
export function PayrollSectionNav() {
  return (
    <SectionNav
      items={[
        { label: 'Process', href: '/payroll/process' },
        { label: 'Finalized', href: '/payroll/finalized' },
        { label: 'Increments', href: '/payroll/increments' },
        { label: 'Salary slips', href: '/payroll/salary-slips' },
      ]}
    />
  );
}
