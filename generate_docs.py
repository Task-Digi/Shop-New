import os
from docx import Document
from docx.shared import Inches, Pt, RGBColor, Cm
from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_LINE_SPACING
from docx.oxml.ns import qn
from docx.oxml import OxmlElement

def create_element(name):
    return OxmlElement(name)

def create_attribute(element, name, value):
    element.set(qn(name), value)

def add_page_number(run):
    fldChar1 = create_element('w:fldChar')
    create_attribute(fldChar1, 'w:fldCharType', 'begin')

    instrText = create_element('w:instrText')
    create_attribute(instrText, 'xml:space', 'preserve')
    instrText.text = "PAGE"

    fldChar2 = create_element('w:fldChar')
    create_attribute(fldChar2, 'w:fldCharType', 'end')

    run._r.append(fldChar1)
    run._r.append(instrText)
    run._r.append(fldChar2)

def set_style(doc):
    # Set default font
    style = doc.styles['Normal']
    font = style.font
    font.name = 'Inter'
    font.size = Pt(11)
    
    # Adjust line spacing
    para_format = style.paragraph_format
    para_format.line_spacing_rule = WD_LINE_SPACING.SINGLE
    para_format.space_after = Pt(10)

def generate_report():
    doc = Document()
    set_style(doc)

    # --- COVER PAGE ---
    # Top Margin Space
    for _ in range(3): doc.add_paragraph()
    
    main_title = doc.add_heading('SHOP ARCHITECTURE & OPERATIONS', 0)
    main_title.alignment = WD_ALIGN_PARAGRAPH.CENTER
    
    subtitle = doc.add_paragraph('Comprehensive Guide for New Developers & Shop Management')
    subtitle.alignment = WD_ALIGN_PARAGRAPH.CENTER
    s_run = subtitle.runs[0]
    s_run.font.size = Pt(22)
    s_run.font.color.rgb = RGBColor(26, 32, 44) # Slate Blue
    s_run.font.bold = True

    doc.add_paragraph('\n' * 4)
    
    info_table = doc.add_table(rows=4, cols=2)
    info_table.alignment = WD_ALIGN_PARAGRAPH.CENTER
    
    details = [
        ("Project Status:", "Live / Production"),
        ("Documentation Date:", "March 17, 2026"),
        ("Key Technologies:", "Laravel, Eloquent ORM, MySQL, Pusher"),
        ("Document Version:", "v3.0.0 (Developer Focused)")
    ]
    
    for i, (key, value) in enumerate(details):
        info_table.rows[i].cells[0].text = key
        info_table.rows[i].cells[1].text = value
        info_table.rows[i].cells[0].paragraphs[0].runs[0].font.bold = True

    doc.add_page_break()

    # --- 1. SYSTEM ECOSYSTEM ---
    doc.add_heading('1. The SHOP System Ecosystem', level=1)
    doc.add_paragraph(
        "The SHOP system is a centralized platform for managing daily Norse operations. At its heart, the system is designed to handle "
        "multiple points of sale, product inventory, and customer relationships with precision. "
        "For a developer new to the project, the primary data hub is the 'sale_data' table, which aggregates information from every transaction "
        "and links it to the product and customer masters."
    )

    modules_table = doc.add_table(rows=1, cols=3)
    modules_table.style = 'Table Grid'
    hdr = modules_table.rows[0].cells
    hdr[0].text = 'Module'
    hdr[1].text = 'Core Responsibility'
    hdr[2].text = 'Primary Controller'
    
    core_modules = [
        ("Sold Registry", "Transactional log of every sale item.", "SaleItemController"),
        ("Daily Sales", "High-level performance metrics per day.", "ReportController"),
        ("Customers", "Customer performance & loyalty tracking.", "ReportController"),
        ("Products", "Product-level sales & graph views.", "ReportController"),
        ("Order Delivery", "Reception & scanning of supplier orders.", "OrderDeliveryController"),
        ("Payroll", "HR compliance & wage generation.", "TimesheetController"),
        ("Farrow & Ball", "Niche brand-specific inventory (ICT).", "ReportController")
    ]
    for n, r, c in core_modules:
        row = modules_table.add_row().cells
        row[0].text = n
        row[1].text = r
        row[2].text = c

    # --- 2. SOLD REGISTRY: THE TRANSACTION LOG ---
    doc.add_page_break()
    doc.add_heading('2. Sold Registry (Transactional Dashboard)', level=1)
    doc.add_paragraph(
        "The Sold Registry (Figure 9) is the master ledger of every individual item sold. While the 'Data Entry' module handles input, "
        "the Sold Registry allows staff to verify, edit, or delete any record in the 'sale_data' repository. "
        "The interface includes powerful search capabilities (via receipt ID or general queries) and displays comprehensive columns: "
        "Date, EAN Code, Description, Base Price, Discount, Sale Price, Sale Qty, Total Value, Added By, and system actions."
    )
    
    # Figure 9: Sold Registry
    img_registry = r'C:\Users\Theepan\.gemini\antigravity\brain\83c36689-338a-4817-ae2f-402b292697bc\media__1773740520015.png'
    if os.path.exists(img_registry):
        doc.add_picture(img_registry, width=Inches(6.2))
        cap = doc.add_paragraph('Figure 9: Sale Item Dashboard - Detail Registry View')
        cap.alignment = WD_ALIGN_PARAGRAPH.CENTER

    doc.add_heading("2.1 Developer's Insight: Data Handlers", level=2)
    doc.add_paragraph(
        "For a new developer, understand that entering data on the Home page creates records in two places. "
        "The 'SalesList' model tracks the batch entry, while 'SaleData' contains individual product line items. "
        "The 'datasearch' method in SaleItemController provides the logic for the search filters and the 50-record default limit shown above. "
        "Direct inline edits trigger an Ajax update on the SaleData model to update quantity, price, or discount on the fly."
    )

    # --- 3. DAILY SALES PERFORMANCE ---
    doc.add_heading('3. Daily Sales Reports', level=1)
    doc.add_paragraph(
        "The Daily Sales report (Figure 10) aggregates sales data by date and location. It provides a quick way to see how the shop is "
        "performing across various branches (e.g., MAJORSTUEN). The view breaks down key metrics including: "
        "Date, Day, Open Time, Close Time, Work Hours, No. Customers, Total Discount, Sale Qty, Average Total Sale, Sale Value Ex-VAT, "
        "and Sale Value Inc-VAT. This high-level dashboard is crucial for daily executive summaries."
    )
    
    # Figure 10: Daily Sales
    img_daily = r'C:\Users\Theepan\.gemini\antigravity\brain\83c36689-338a-4817-ae2f-402b292697bc\media__1773740544677.png'
    if os.path.exists(img_daily):
        doc.add_picture(img_daily, width=Inches(6.2))
        cap = doc.add_paragraph('Figure 10: Aggregated Daily Sales Performance View')
        cap.alignment = WD_ALIGN_PARAGRAPH.CENTER

    doc.add_paragraph(
        "The system highlights 'No. Customers' and 'No. Sold' for each day. Clicking a specific customer (shown in Figure 10's detail list) "
        "triggers a drill-down report filtered to that exact customer's transaction history."
    )

    # --- 4. CUSTOMER INTELLIGENCE ---
    doc.add_page_break()
    doc.add_heading('4. Customer-Performance Reports', level=1)
    doc.add_paragraph(
        "The Customer-Report View (Figure 11) ranks customers by total sales contribution. It serves as a light CRM tool, "
        "showing which customers are most active and their total spend across set periods. There are distinct quick filters for: "
        "Today, This Week, Last 7 Days, Last 14/30/90 Days, This Month, and This Year. The tabular data tracks Total Sale Count "
        "and Net Worth (NOK), identifying top buyers instantly."
    )
    
    # Figure 11: Customer Report
    img_cust = r'C:\Users\Theepan\.gemini\antigravity\brain\83c36689-338a-4817-ae2f-402b292697bc\media__1773740672405.png'
    if os.path.exists(img_cust):
        doc.add_picture(img_cust, width=Inches(6.2))
        cap = doc.add_paragraph('Figure 11: Customer Contribution & Activity Ledger')
        cap.alignment = WD_ALIGN_PARAGRAPH.CENTER

    doc.add_heading('4.1 CRM Status Tracking', level=2)
    doc.add_paragraph(
        "The 'index' method in ReportController joins the 'sale_data' with the 'customers' table to find flags like 'KS_exists'. "
        "This identifies legacy customers or those with special CRM profiles directly in the report view."
    )

    # --- 5. PRODUCT PERFORMANCE & TRENDS ---
    doc.add_heading('5. Product Performance Ledger', level=1)
    doc.add_paragraph(
        "The Products module provides two perspectives: a tabular performance list (Figure 12) and a visual trend graph (Figure 13). "
        "Managers use this to identify top-selling items and inventory patterns. The detailed product breakdown includes specific EAN Codes, "
        "descriptions, sold quantities, average item values, and cumulative gross sales (Ex-VAT)."
    )
    
    # Figure 12: Product Table
    img_prod_table = r'C:\Users\Theepan\.gemini\antigravity\brain\83c36689-338a-4817-ae2f-402b292697bc\media__1773740693580.png'
    if os.path.exists(img_prod_table):
        doc.add_picture(img_prod_table, width=Inches(6.2))
        cap = doc.add_paragraph('Figure 12: Individual Product Sales Breakdown')
        cap.alignment = WD_ALIGN_PARAGRAPH.CENTER

    # Figure 13: Product Graph
    img_prod_graph = r'C:\Users\Theepan\.gemini\antigravity\brain\83c36689-338a-4817-ae2f-402b292697bc\media__1773740719849.png'
    if os.path.exists(img_prod_graph):
        doc.add_picture(img_prod_graph, width=Inches(5.0))
        cap = doc.add_paragraph('Figure 13: Product Trend Analysis - Graph View')
        cap.alignment = WD_ALIGN_PARAGRAPH.CENTER
        para = doc.paragraphs[-2]
        para.alignment = WD_ALIGN_PARAGRAPH.CENTER

    # --- 6. FARROW & BALL (ICT) ---
    doc.add_page_break()
    doc.add_heading('6. Farrow & Ball (Specialized ICT Inventory)', level=1)
    doc.add_paragraph(
        "The specialized ICT module handles the Farrow & Ball brand colors and stock. Unlike generic products, this table (ict) "
        "stores complex attributes like color codes, finishes, and specific base codes. The interface (Figure 14) gives a direct list of "
        "ICT products, displaying ID, EAN CODE, COLOUR NAME, FINISH, TIN SIZE, and BASE DESCRIPTION. More importantly, it features inline "
        "qty adjustment controls allowing staff to increment or decrement the stock quickly."
    )
    
    # Figure 14: Farrow & Ball
    img_fandb = r'C:\Users\Theepan\.gemini\antigravity\brain\a6b6c090-ac04-491f-922f-89837ce41828\media__1773741798450.png'
    if os.path.exists(img_fandb):
        doc.add_picture(img_fandb, width=Inches(6.2))
        cap = doc.add_paragraph('Figure 14: ICT Products List - Full Farrow & Ball Inventory View')
        cap.alignment = WD_ALIGN_PARAGRAPH.CENTER

    doc.add_heading('6.1 Real-Time Stock Management', level=2)
    doc.add_paragraph(
        "The 'updateQuantity' function in ReportController allows instant modification of the 'qty' field in the ICT table. "
        "Developers should note that updates are performed using the 'ean_code_base' as the unique key to ensure all matching tins (regardless of finish) "
        "maintain consistent stock levels. The +/- interface interacts asynchronously via Javascript to fire these adjustments."
    )

    # --- 7. DEVELOPER ONBOARDING SUMMARY ---
    doc.add_heading('7. Developer Onboarding Quick-Ref', level=1)
    doc.add_paragraph(
        "To extend the SHOP system, use the following mapping of logic to physical file locations:"
    )
    
    ref_table = doc.add_table(rows=1, cols=3)
    ref_table.style = 'Table Grid'
    hdr = ref_table.rows[0].cells
    hdr[0].text = 'Area'
    hdr[1].text = 'Laravel Route/Path'
    hdr[2].text = 'Model Dependency'
    
    refs = [
        ("Data Entry", "/add", "SaleItem, SalesList"),
        ("Reporting", "/report", "SaleData (Aggregates)"),
        ("Customer API", "/get-customers-by-date", "DB Raw Queries"),
        ("ICT Inventory", "/ict", "ICT model"),
        ("Templates", "/resources/views/reports", "Blade Engine")
    ]
    for n, r, d in refs:
        row = ref_table.add_row().cells
        row[0].text = n
        row[1].text = r
        row[2].text = d

    # --- FOOTER ---
    section = doc.sections[0]
    footer = section.footer
    f_p = footer.paragraphs[0]
    f_p.alignment = WD_ALIGN_PARAGRAPH.RIGHT
    f_p.add_run("Internal Use Only - SHOP Engineering | Page ")
    add_page_number(f_p.add_run())

    # Save
    save_path = r'C:\Users\Theepan\Videos\Shop\SHOP_System_Documentation_V3.docx'
    doc.save(save_path)
    print(f"Developer Onboarding Document saved successfully at: {save_path}")

if __name__ == "__main__":
    generate_report()
