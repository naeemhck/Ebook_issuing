# Reports Guide

[Back to the documentation index](../../README.md)

The release manages 10 Koha Saved Reports:

1. eBook lifecycle summary
2. Requests awaiting action
3. Request history
4. Active digital loans
5. Completed digital loans
6. Renewal activity
7. Most-used eBook titles
8. Department usage
9. Staff activity
10. Audit trail

Open **More → Reports → Saved reports → Digital Circulation → eBooks**, select a report, choose its runtime filters, and run it. The native Item Type parameter supports selecting `EBOOK` or another classification.

Catalogue and item-type data identify material type. Plugin request, loan, and event tables provide the Digital Circulation lifecycle. The managed SQL prevents multiple item records for one bibliographic record from multiplying lifecycle counts. An empty optional filter represents all supported values.
