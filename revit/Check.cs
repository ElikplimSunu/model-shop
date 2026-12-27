// Only in the check build (dotnet build -p:Check=true): with MODEL_SHOP_CHECK set to a folder, Revit works through its
// buildings by itself when it starts, writes what it measured to report.txt there, with pictures, and closes.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Autodesk.Revit.DB;
using Autodesk.Revit.DB.Architecture;
using Autodesk.Revit.UI;
using Autodesk.Revit.UI.Events;

namespace ModelShop;

static class Check
{
    static string dir = "";
    static void Say(string s) => File.AppendAllText(Path.Combine(dir, "report.txt"), s + "\n");
    static double M(double ft) => UnitUtils.ConvertFromInternalUnits(ft, UnitTypeId.Meters);
    static double M2(double ft2) => UnitUtils.ConvertFromInternalUnits(ft2, UnitTypeId.SquareMeters);

    public static void WhenReady(UIControlledApplication app)
    {
        if (Environment.GetEnvironmentVariable("MODEL_SHOP_CHECK") is not { Length: > 0 } d) return;
        dir = d;
        app.DialogBoxShowing += (_, e) => { Say($"  (Revit showed a window: {e.DialogId}{(e is TaskDialogShowingEventArgs t ? ", " + t.Message : "")})"); if (e.DialogId != "Dialog_Revit_DocWarnDialog") e.OverrideResult(1); };
        app.ControlledApplication.FailuresProcessing += (_, e) =>
        {
            var a = e.GetFailuresAccessor();
            foreach (var g in a.GetFailureMessages().GroupBy(f => (f.GetSeverity(), f.GetDescriptionText()))) Say($"  {g.Count()} x {g.Key.Item1}: {g.Key.Item2}");
            a.DeleteAllWarnings(); // or a window about them stops everything
        };
        void Once(object? sender, IdlingEventArgs e)
        {
            app.Idling -= Once;
            var ui = (UIApplication)sender!;
            Say($"Revit {ui.Application.VersionNumber}, build {ui.Application.VersionBuild}, {DateTime.Now:yyyy-MM-dd HH:mm}");
            foreach (var line in File.ReadAllLines(Path.Combine(dir, "job.txt")).Where(l => l.Trim().Length > 0))
            {
                var (what, file) = (line.Split(' ', 2)[0], Path.Combine(dir, line.Split(' ', 2)[1].Trim()));
                Say($"\n== {what} {Path.GetFileName(file)}");
                try { Run(ui, what, file); }
                catch (Exception x) { Say($"  FAILED {x.GetType().Name}: {x.Message}\n{x.StackTrace}"); }
            }
            Say("\nDone.");
            ui.PostCommand(RevitCommandId.LookupPostableCommandId(PostableCommand.ExitRevit));
        }
        app.Idling += Once;
    }

    static void Run(UIApplication ui, string what, string file)
    {
        var app = ui.Application;
        var name = $"{Path.GetFileNameWithoutExtension(file)}-{what}";
        var watch = System.Diagnostics.Stopwatch.StartNew();
        Document doc = what == "open" ? app.OpenIFCDocument(file, new() { Intent = Autodesk.Revit.DB.IFC.IFCImportIntent.Parametric, Action = Autodesk.Revit.DB.IFC.IFCImportAction.Open }) : app.NewProjectDocument(File.ReadAllText(Path.Combine(dir, "template.txt")).Trim());
        try
        {
            switch (what)
            {
                case "build":
                    var made = new Builder(doc, Building.Read(file)).Build();
                    Say($"  {made}");
                    foreach (var s in made.Left) Say($"  look at: {s}");
                    break;
                case "link":
                    var cache = Path.Combine(Path.GetTempPath(), Path.GetFileName(file) + ".RVT");
                    var twin = app.OpenIFCDocument(file, new() { Intent = Autodesk.Revit.DB.IFC.IFCImportIntent.Reference, Action = Autodesk.Revit.DB.IFC.IFCImportAction.Open });
                    twin.SaveAs(cache, new SaveAsOptions { OverwriteExistingFile = true }); // the same twin that Link IFC makes beside a file
                    twin.Close(false);
                    In(doc, () => { var r = RevitLinkType.CreateFromIFC(doc, file, cache, false, new RevitLinkOptions(false)); RevitLinkInstance.Create(doc, r.ElementId); });
                    if (new FilteredElementCollector(doc).OfClass(typeof(RevitLinkInstance)).Cast<RevitLinkInstance>().FirstOrDefault()?.GetLinkDocument() is { } inside) { Measure(inside); Spaces(inside); }
                    else Say("  the link has no document");
                    break;
                case "dxf":
                    In(doc, () =>
                    {
                        var plan = Views(doc, ViewType.FloorPlan).First();
                        doc.Link(file, new DWGImportOptions { Unit = ImportUnit.Default, Placement = ImportPlacement.Origin }, plan, out var id);
                        var b = doc.GetElement(id).get_BoundingBox(plan);
                        Say($"  from {M(b.Min.X):F3}, {M(b.Min.Y):F3} to {M(b.Max.X):F3}, {M(b.Max.Y):F3} m; layers {string.Join(", ", doc.GetElement(id).Category.SubCategories.Cast<Category>().Select(c => c.Name))}");
                    });
                    break;
                case "gbxml":
                    In(doc, () => Say($"  import {(doc.Import(file, new GBXMLImportOptions()) ? "accepted" : "refused")}"));
                    break;
            }
            if (what is "build" or "open" or "gbxml") Measure(doc);
            Pictures(doc, name);
            if (what == "build") doc.SaveAs(Path.Combine(dir, name + ".rvt"), new SaveAsOptions { OverwriteExistingFile = true });
        }
        finally { doc.Close(false); }
        Say($"  {watch.Elapsed.TotalSeconds:F0} s");
    }

    static void In(Document doc, Action act) { using var t = new Transaction(doc, "Check"); t.Start(); act(); t.Commit(); }

    static IEnumerable<ViewPlan> Views(Document doc, ViewType type) => new FilteredElementCollector(doc).OfClass(typeof(ViewPlan)).Cast<ViewPlan>().Where(v => !v.IsTemplate && v.ViewType == type);

    static void Measure(Document doc)
    {
        List<Element> Of(BuiltInCategory c) => new FilteredElementCollector(doc).OfCategory(c).WhereElementIsNotElementType().ToList();
        foreach (var l in new FilteredElementCollector(doc).OfClass(typeof(Level)).Cast<Level>().OrderBy(l => l.Elevation)) Say($"  level {l.Name} at {M(l.Elevation):F3} m");
        foreach (var g in Of(BuiltInCategory.OST_Grids).Cast<Grid>()) Say($"  grid {g.Name} through {M(g.Curve.GetEndPoint(0).X):F3}, {M(g.Curve.GetEndPoint(0).Y):F3}");
        foreach (var g in Of(BuiltInCategory.OST_Walls).GroupBy(w => (Name: (w as Wall)?.WallType.Name ?? w.GetType().Name + " " + w.Name, Wide: w is Wall x ? M(x.Width) : 0)).OrderBy(g => g.Key.Name))
            Say($"  {g.Count()} walls {g.Key.Name}, {g.Key.Wide * 1000:F0} mm, {g.Sum(w => w.Location is LocationCurve c ? M(c.Curve.Length) : 0):F3} m along, {g.Sum(w => M2(w.get_Parameter(BuiltInParameter.HOST_AREA_COMPUTED)?.AsDouble() ?? 0)):F3} m2");
        foreach (var w in Of(BuiltInCategory.OST_Walls)) if (w.get_Parameter(BuiltInParameter.ALL_MODEL_INSTANCE_COMMENTS)?.AsString() is { Length: > 0 } said) Say($"  wall {w.Name}: {said}");
        foreach (var (c, word) in new[] { (BuiltInCategory.OST_Doors, "door"), (BuiltInCategory.OST_Windows, "window") })
            foreach (var g in Of(c).GroupBy(d => $"{(doc.GetElement(d.GetTypeId()) as FamilySymbol)?.FamilyName ?? d.GetType().Name}: {d.Name}, {Size(doc, d)}").OrderBy(g => g.Key)) Say($"  {g.Count()} {word}s {g.Key}");
        foreach (var d in Of(BuiltInCategory.OST_Doors).OfType<FamilyInstance>().Where(d => d.Location is LocationPoint)) Say($"  door {d.Symbol.get_Parameter(BuiltInParameter.WINDOW_TYPE_ID)?.AsString()} at {At(((LocationPoint)d.Location).Point)} faces {Way(d.FacingOrientation)} hand {Way(d.HandOrientation)} from {d.FromRoom?.Number} to {d.ToRoom?.Number}; {d.get_Parameter(BuiltInParameter.ALL_MODEL_INSTANCE_COMMENTS)?.AsString()}");
        foreach (var r in Of(BuiltInCategory.OST_Rooms).OrderBy(r => (r as Room)?.Number ?? r.Name))
            Say(r is Room m ? $"  room {m.Number} | {m.get_Parameter(BuiltInParameter.ROOM_NAME).AsString()} | {M2(m.Area):F3} m2 | {m.Level?.Name} | {m.get_Parameter(BuiltInParameter.ALL_MODEL_INSTANCE_COMMENTS)?.AsString()}"
                : $"  room shape {r.Name}: {string.Join("; ", r.Parameters.Cast<Parameter>().Where(p => p.HasValue && (p.Definition.Name.Contains("Name") || p.Definition.Name.Contains("Area") || p.Definition.Name.Contains("Number") || p.Definition.Name.Contains("Mark"))).Select(p => $"{p.Definition.Name}={p.AsValueString() ?? p.AsString()}"))}");
        Say("  everything: " + string.Join(", ", new FilteredElementCollector(doc).WhereElementIsNotElementType().Where(e => e.Category is { CategoryType: CategoryType.Model } && e.get_BoundingBox(null) is not null).GroupBy(e => $"{e.Category.Name} ({e.GetType().Name})").OrderBy(g => g.Key).Select(g => $"{g.Count()} {g.Key}")));
        Say("  materials: " + string.Join(", ", new FilteredElementCollector(doc).OfClass(typeof(Material)).Cast<Material>().Take(40).Select(m => $"{m.Name} {m.Color.Red}/{m.Color.Green}/{m.Color.Blue}{(m.Transparency > 0 ? $" {m.Transparency}% clear" : "")}")));
        var warned = doc.GetWarnings();
        Say($"  {warned.Count} warnings kept in the file{string.Concat(warned.GroupBy(w => w.GetDescriptionText()).Select(g => $"\n    {g.Count()} x {g.Key}"))}");
    }

    /// <summary>The rooms of a linked .ifc: Revit keeps each as a plain shape, and what the file says of it as parameters.</summary>
    static void Spaces(Document doc)
    {
        static string Told(Parameter p) => p.AsValueString() ?? p.AsString() ?? "";
        var spaces = new FilteredElementCollector(doc).WhereElementIsNotElementType().OfType<DirectShape>().Where(e => e.Parameters.Cast<Parameter>().Any(p => p.HasValue && Told(p).Contains("IfcSpace", StringComparison.OrdinalIgnoreCase))).ToList();
        Say($"  {spaces.Count} rooms as shapes");
        foreach (var e in spaces) Say($"  room shape {e.Category?.Name}: {string.Join("; ", e.Parameters.Cast<Parameter>().Where(p => p.HasValue && Told(p) != "").OrderBy(p => p.Definition.Name).Select(p => $"{p.Definition.Name}={Told(p)}"))}");
    }

    static string At(XYZ p) => $"{M(p.X):F3}, {M(p.Y):F3}, {M(p.Z):F3}";
    static string Way(XYZ p) => $"{p.X:F2},{p.Y:F2}";
    static string Size(Document doc, Element d)
    {
        var s = doc.GetElement(d.GetTypeId());
        double? Of(params BuiltInParameter[] ps) => ps.Select(p => s?.get_Parameter(p) ?? d.get_Parameter(p)).FirstOrDefault(p => p is { HasValue: true })?.AsDouble();
        var (w, h, sill) = (Of(BuiltInParameter.DOOR_WIDTH, BuiltInParameter.WINDOW_WIDTH, BuiltInParameter.FAMILY_WIDTH_PARAM), Of(BuiltInParameter.DOOR_HEIGHT, BuiltInParameter.WINDOW_HEIGHT, BuiltInParameter.FAMILY_HEIGHT_PARAM), d.get_Parameter(BuiltInParameter.INSTANCE_SILL_HEIGHT_PARAM)?.AsDouble());
        return $"{(w is { } a ? $"{M(a):F3}" : "?")} x {(h is { } b ? $"{M(b):F3}" : "?")} m, sill {(sill is { } c ? $"{M(c):F3}" : "?")}";
    }

    static void Pictures(Document doc, string name)
    {
        var views = Views(doc, ViewType.FloorPlan).Where(v => new FilteredElementCollector(doc, v.Id).OfCategory(BuiltInCategory.OST_Walls).Any()).Cast<View>().ToList();
        if (views.Count == 0) views.AddRange(Views(doc, ViewType.FloorPlan).Take(1));
        In(doc, () =>
        {
            foreach (var v in views) { v.DetailLevel = ViewDetailLevel.Fine; if (new FilteredElementCollector(doc, v.Id).OfCategory(BuiltInCategory.OST_RoomTags).GetElementCount() == 0) Tag(doc, v); }
            var type = new FilteredElementCollector(doc).OfClass(typeof(ViewFamilyType)).Cast<ViewFamilyType>().First(t => t.ViewFamily == ViewFamily.ThreeDimensional);
            var solid = View3D.CreateIsometric(doc, type.Id);
            solid.DisplayStyle = DisplayStyle.ShadingWithEdges;
            views.Add(solid);
        });
        foreach (var v in views)
            doc.ExportImage(new ImageExportOptions { ExportRange = ExportRange.SetOfViews, FilePath = Path.Combine(dir, name), HLRandWFViewsFileType = ImageFileType.PNG, ShadowViewsFileType = ImageFileType.PNG, ZoomType = ZoomFitType.FitToPage, PixelSize = 1800, ImageResolution = ImageResolution.DPI_150 }.With(v));
    }

    static ImageExportOptions With(this ImageExportOptions o, View v) { o.SetViewsAndSheets([v.Id]); return o; }

    static void Tag(Document doc, View v)
    {
        if (v is not ViewPlan { GenLevel: { } level } || !new FilteredElementCollector(doc).OfCategory(BuiltInCategory.OST_RoomTags).WhereElementIsElementType().Any()) return;
        foreach (var r in new FilteredElementCollector(doc).OfCategory(BuiltInCategory.OST_Rooms).OfType<Room>().Where(r => r.LevelId == level.Id && r.Location is LocationPoint))
        { var p = ((LocationPoint)r.Location).Point; doc.Create.NewRoomTag(new LinkElementId(r.Id), new UV(p.X, p.Y), v.Id); }
    }
}
